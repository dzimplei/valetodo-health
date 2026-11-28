import { createConnection, createServer } from "node:net";
import { relative } from "node:path";

const destination=process.argv[2];
const root=process.argv[3] || "/run/valetodo-browser";
if (!root.startsWith("/run/") || !destination || !/^workers\/worker-[a-zA-Z0-9]+\/egress\.sock$/.test(relative(root,destination))) process.exit(1);
const relay=createServer(client=>{
  const tunnel=createConnection(destination);
  client.on("error",()=>tunnel.destroy());
  tunnel.on("error",()=>client.destroy());
  client.on("close",()=>tunnel.destroy());
  tunnel.on("close",()=>client.destroy());
  client.pipe(tunnel).pipe(client);
});
relay.maxConnections=40;
relay.listen(9122,"127.0.0.1",()=>console.log("ready"));
