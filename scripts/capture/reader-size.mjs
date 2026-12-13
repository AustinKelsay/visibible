// Measure the scripts the production reader actually sends on the initial HTML route.
// Run against a local 'next start', with the same route and gzip settings as V2.
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
const base = new URL(process.argv[2] ?? "http://127.0.0.1:3220");
assert.equal(base.hostname, "127.0.0.1");
const response = await fetch(new URL("/john/1/6", base), { redirect: "error" });
assert.equal(response.status, 200);
const html = await response.text();
assert.match(html, /There came a man sent from God/);
const urls = new Set(Array.from(html.matchAll(/<script[^>]+src="(\/_next\/static\/[^"]+\.js(?:\?[^"]*)?)"/g), match => match[1]));
assert.ok(urls.size, "No script tags measured");
let bytes = 0;
for (const path of urls) {
  const file = await fetch(new URL(path, base), { redirect: "error" });
  assert.equal(file.status, 200);
  const size = gzipSync(await file.arrayBuffer()).length;
  console.log(path, size);
  bytes += size;
}
console.log({ scripts: urls.size, gzipBytes: bytes, htmlGzipBytes: gzipSync(html).length });
assert.ok(bytes < 200000, "Reader initial script target is under 200,000 gzip bytes");
export { bytes };
