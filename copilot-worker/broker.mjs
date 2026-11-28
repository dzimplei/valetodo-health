import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { chmod, unlink } from "node:fs/promises";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = process.env.RUNTIME_DIRECTORY || "/run/salus-copilot";
const socket = root + "/agent.sock";
const worker = fileURLToPath(new URL("./worker.mjs", import.meta.url));
const serverLoginFile = process.env.SALUS_CODEX_AUTH_FILE;
const active = new Set();
const validAccount = /^(?:owner|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;
const validModes = new Set(["read", "insurance", "revenue"]);
const send = (stream, data) => stream.write(JSON.stringify(data) + "\n");
await unlink(socket).catch(error => { if (error.code !== "ENOENT") throw error; });

function serverLogin() {
  const {auth_mode, tokens} = JSON.parse(readFileSync(serverLoginFile, "utf8"));
  const accessToken = tokens?.access_token;
  const claims = JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8"));
  if (auth_mode !== "chatgpt" || !(claims.exp > Date.now()/1000 + 180)) throw Error("Codex login needs renewal");
  return {auth_mode, last_refresh:new Date().toISOString(), tokens:{
    id_token:tokens.id_token, access_token:accessToken, account_id:tokens.account_id, refresh_token:"",
  }};
}

const server = createServer(connection => {
  const lines = createInterface({ input: connection, crlfDelay: Infinity });
  let child, account, unit;
  let result = false;
  const timeout = setTimeout(() => connection.destroy(), 185_000);
  function failed() {
    if (!connection.destroyed && !result) connection.end('{"type":"error"}\n');
  }
  connection.on("error", () => {});
  connection.once("close", () => {
    clearTimeout(timeout);
    lines.close();
    if (child && child.exitCode === null && child.signalCode === null) {
      const stop = spawn("/usr/bin/systemctl", ["stop", unit], { stdio: "ignore" });
      stop.on("error", () => {});
    }
  });
  lines.on("line", line => {
    try {
      if (line.length > (child ? 96_000 : 14_120_000)) return connection.destroy();
      const frame = JSON.parse(line);
      if (child) {
        if (frame.type !== "tool-result") return connection.destroy();
        return send(child.stdin, frame);
      }
      const useServerLogin = frame.useServerLogin === true;
      const validAuth = useServerLogin ? Boolean(serverLoginFile) :
        typeof frame.token === "string" && frame.token.length > 0 && frame.token.length <= 512;
      if (frame.type !== "start" || typeof frame.account !== "string" || !validAccount.test(frame.account) ||
          !validModes.has(frame.mode) || !validAuth ||
          active.has(frame.account) || active.size >= 3) return failed();

      const login = useServerLogin ? serverLogin() : undefined;
      account = frame.account;
      active.add(account);
      const identity = "salus-a-" + createHash("sha256").update(account).digest("hex").slice(0, 20);
      unit = identity + "-" + randomUUID() + ".service";
      const home = "/run/" + unit.slice(0, -8);
      child = spawn("/usr/bin/systemd-run", ["--unit=" + unit, "--quiet", "--wait", "--pipe", "--collect",
        "--property=DynamicUser=yes", "--property=User=" + identity, "--property=RuntimeDirectory=" + home.slice(5),
        "--property=RuntimeDirectoryMode=0700", "--property=WorkingDirectory=" + home,
        "--property=PrivateTmp=yes", "--property=PrivateDevices=yes", "--property=ProtectSystem=strict",
        "--property=ProtectHome=yes", "--property=NoNewPrivileges=yes", "--property=UMask=0077",
        "--property=ProtectProc=invisible", "--property=ProtectKernelTunables=yes", "--property=RestrictSUIDSGID=yes",
        "--property=MemoryMax=512M", "--property=TasksMax=64", "--property=RuntimeMaxSec=180",
        "--property=InaccessiblePaths=-/var/lib/valetodo-health -/run/valetodo-browser -/run/salus-copilot -/srv/dzimplei-proto",
        "--setenv=HOME=" + home, "/usr/bin/node", worker], { stdio: ["pipe", "pipe", "ignore"] });
      child.stdin.on("error", failed);
      child.on("error", failed);
      child.once("close", () => { active.delete(account); failed(); });
      const replies = createInterface({ input: child.stdout, crlfDelay: Infinity });
      replies.on("line", line => {
        try {
          if (line.length > 96_000) return connection.destroy();
          const frame = JSON.parse(line);
          if (frame.type === "result" || frame.type === "error") {
            result = true;
            connection.end(line + "\n");
          } else if (frame.type === "tool" || frame.type === "session") {
            send(connection, frame);
          }
        } catch { connection.destroy(); }
      });
      send(child.stdin, {...frame, login});
    } catch { connection.destroy(); }
  });
});
server.listen(socket, () => { void chmod(socket, 0o660); });
