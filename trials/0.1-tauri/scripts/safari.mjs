// Opens the built page in Safari and collects its two-minute frame test.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";

const out = process.argv[2];
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer((req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (req.method === "POST") {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      writeFileSync(out, body);
      res.end();
      if (path === "/finish") {
        console.log(JSON.parse(body).tenSecondBuckets?.map((b) => b.fps).join(", ") ?? body);
        process.exit(0);
      }
    });
    return;
  }
  try {
    const file = join("dist", normalize(path === "/" ? "index.html" : path));
    res.setHeader("content-type", types[extname(file)] ?? "application/octet-stream");
    res.end(readFileSync(file));
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
server.listen(0, "127.0.0.1", () => {
  execFileSync("open", ["-a", "Safari", `http://127.0.0.1:${server.address().port}/?bench=sustained`]);
});
setTimeout(() => {
  console.error("Safari did not finish in four minutes");
  process.exit(1);
}, 240_000);
