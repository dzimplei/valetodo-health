import { AsyncLocalStorage } from "node:async_hooks";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";

export const statePath = process.env.STATE_DIRECTORY ?? process.env.VALETODO_STATE ?? "./state";
mkdirSync(statePath, { recursive: true, mode: 0o700 });
export const validTenant = (id: string) => id === "owner" || /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
const scope = new AsyncLocalStorage<string>();
export const withTenant = <T>(id: string, task: () => T): T => {
  if (!validTenant(id)) throw new Error("Invalid account");
  return scope.run(id, task);
};
export function accountId() {
  const id = scope.getStore();
  if (!id) throw new Error("No account in scope");
  return id;
}
export function tenantPath(id = accountId()) {
  if (!validTenant(id)) throw new Error("Invalid account");
  const path = id === "owner" ? statePath : join(statePath,"accounts",id);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}
export function getOrCreateSecret(filename: string, length: number) {
  const path = join(statePath, filename);
  if (!existsSync(path)) {
    try { writeFileSync(path, randomBytes(length), { mode: 0o600, flag: "wx" }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  return readFileSync(path);
}
const key = getOrCreateSecret("data.key",32);
const marker = Buffer.from("VD1");
function cipherKey(purpose: string) {
  return createHmac("sha256", key).update(`${accountId()}\0${purpose}`).digest();
}
export function seal(data: Uint8Array, purpose: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(purpose), iv);
  return Buffer.concat([marker, iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
}
export function openSealed(data: Buffer, purpose: string) {
  if (!data.subarray(0,3).equals(marker)) throw new Error("Invalid ciphertext");
  const cipher = createDecipheriv("aes-256-gcm", cipherKey(purpose), data.subarray(3,15));
  cipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([cipher.update(data.subarray(15,-16)),cipher.final()]);
}
export function privateJson<T>(name: string): T | null {
  const path = join(tenantPath(),name);
  return existsSync(path) ? JSON.parse(openSealed(readFileSync(path),name).toString("utf8")) : null;
}
export function savePrivateJson(name: string, value: unknown) {
  const path = join(tenantPath(),name);
  const pending = path + "." + randomBytes(6).toString("hex");
  writeFileSync(pending,seal(Buffer.from(JSON.stringify(value)),name),{mode:0o600,flag:"wx"});
  renameSync(pending,path);
}
export function deletePrivateJson(name: string) {
  rmSync(join(tenantPath(),name),{force:true});
}

const migrationPath = new URL("./migrations/", import.meta.url);
const files = readdirSync(migrationPath).filter(name => name.endsWith(".sql")).sort();
const handles = new Map<string, DatabaseSync>();
function tenantDb() {
  const id = accountId();
  const known = handles.get(id);
  if (known) {
    handles.delete(id);
    handles.set(id,known);
    return known;
  }
  if (handles.size >= 24) {
    const least = handles.keys().next().value!;
    handles.get(least)!.close();
    handles.delete(least);
  }
  const database = new DatabaseSync(join(tenantPath(),"valetodo.sqlite"));
  database.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS valetodo_migrations (name TEXT PRIMARY KEY)");
  for (const name of files) {
    if (database.prepare("SELECT 1 FROM valetodo_migrations WHERE name = ?").get(name)) continue;
    database.exec("BEGIN IMMEDIATE");
    try {
      database.exec(readFileSync(new URL(name,migrationPath),"utf8"));
      database.prepare("INSERT INTO valetodo_migrations VALUES (?)").run(name);
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      database.close();
      throw error;
    }
  }
  handles.set(id,database);
  return database;
}

function prepare(sql: string) {
  const account = accountId();
  const prepareBound = () => {
    if (accountId() !== account) throw new Error("Statement scope changed");
    return tenantDb().prepare(sql);
  };
  return { bind: (...values: SQLInputValue[]) => ({
    first<T = Record<string,unknown>>() { return (prepareBound().get(...values) as T | undefined) ?? null; },
    all<T = Record<string,unknown>>() { return {results:prepareBound().all(...values) as T[]}; },
    run() { return {meta:{changes:Number(prepareBound().run(...values).changes)}}; },
    execute() { return /^\s*SELECT\b/i.test(sql) ? this.all() : this.run(); },
  }) };
}
function attachmentPath(key: string) {
  const id = /^receipts\/owner\/([0-9a-f-]{36})$/.exec(key)?.[1];
  if (!id) throw new Error("Invalid receipt key");
  const dir = join(tenantPath(),"receipts");
  mkdirSync(dir,{recursive:true,mode:0o700});
  return join(dir,id);
}
export const env = {
  DB: {
    prepare,
    batch(statements: Array<{execute:()=>unknown}>) {
      const database = tenantDb();
      database.exec("BEGIN IMMEDIATE");
      try {
        const result = statements.map(statement => statement.execute());
        database.exec("COMMIT");
        return result as Array<{results?:unknown[]}>;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  },
  BUCKET: {
    async get(key: string) {
      const path = attachmentPath(key);
      if (!existsSync(path)) return null;
      const data = readFileSync(path);
      if (data.subarray(0,3).equals(marker)) return {body:new Uint8Array(openSealed(data,key))};
      if (accountId() !== "owner") throw new Error("Unexpected receipt format");
      return {body:new Uint8Array(data)};
    },
    async put(key: string, data: ArrayBuffer, _options: object) {
      writeFileSync(attachmentPath(key), seal(new Uint8Array(data),key),{mode:0o600,flag:"wx"});
    },
    async delete(key: string) { rmSync(attachmentPath(key),{force:true}); },
  },
};
