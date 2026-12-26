// A private Next production server. Exercise the built-in WEB fallback without contacting the Bible API.
import { createServer } from "node:http";
import next from "next";

globalThis.fetch = async () => { throw new Error("Offline story evaluation"); };
const app = next({ dev: false, hostname: "127.0.0.1" });
const handle = app.getRequestHandler();
await app.prepare();
const server = createServer((req, res) => handle(req, res));
server.listen(0, "127.0.0.1", () => process.send(server.address().port));
process.on("disconnect", () => server.close(() => process.exit(0)));
