// Minimal static server for the REPO ROOT (the add-in imports ../engine/dist and
// ../validator). Plain http on localhost; Office hosts normally require https,
// so a real sideload needs a local certificate (see README.md). Not a test target.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, extname, normalize } from "node:path";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".xml": "application/xml" };
const port = Number(process.env.PORT || 3000);

createServer(async (req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^([/\\]\.\.)+/, "");
  try {
    const body = await readFile(join(root, p));
    res.writeHead(200, { "content-type": types[extname(p)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, () => console.log(`serving ${root} on http://localhost:${port}/excel-addin/taskpane.html`));
