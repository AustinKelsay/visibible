import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from "@/lib/csrf-constants";
import { illustratedChapters } from "@/lib/paintings";

const env = parseEnv(readFileSync(".env.local", "utf8"));
const origin = "http://127.0.0.1:3219";
assert.equal(env.NEXT_PUBLIC_APP_URL, origin);
assert.equal(env.NEXT_PUBLIC_CONVEX_URL, "http://127.0.0.1:3390");
assert.match(env.CONVEX_DEPLOYMENT ?? "", /^anonymous:/);
const request = async (path: string, init?: RequestInit) => {
  const result = await fetch(origin + path, { ...init, redirect: "error" });
  assert.equal(result.status, 200, path + " returned " + result.status);
  return result;
};
const manifest = JSON.parse(readFileSync("docs/baseline/edition.json", "utf8"));
let count = 0;
for (const { slug, chapter, verses } of illustratedChapters) {
  const response = await request("/api/public/images/chapters/" + slug + "/" + chapter);
  const { data } = await response.json();
  for (const verse of verses) {
    const item = data.verses.find((entry: { verse: number }) => entry.verse === verse);
    assert.equal(item.pageUrl, [origin, slug, chapter, verse].join("/"));
    const url = new URL(item.image.imageUrl);
    assert.equal(url.origin, "http://127.0.0.1:3391");
    const bytes = await (await fetch(url, { redirect: "error" })).arrayBuffer();
    const digest = createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
    assert.equal(digest, manifest[[slug, chapter, verse].join("-")][0], item.reference);
    count++;
  }
}
assert.equal(count, 88);
console.log("All 88 archived public image responses match their verse and file hash.");

const session = await request("/api/session", { method: "POST", headers: { origin } });
const guest = await session.json();
assert.equal(guest.tier, "paid");
const cookies = session.headers.getSetCookie().map(row => row.split(";")[0]);
const csrf = cookies.find(row => row.startsWith(CSRF_COOKIE_NAME + "="))?.split("=")[1];
assert.ok(csrf);
const headers = { origin, cookie: cookies.join("; "), [CSRF_HEADER_NAME]: csrf, "Content-Type": "application/json" };
const token = await request("/api/convex-token", { method: "POST", headers });
assert.ok((await token.json()).token);
assert.ok(env.ADMIN_PASSWORD);
await request("/api/admin-login", { method: "POST", headers, body: JSON.stringify({ password: env.ADMIN_PASSWORD }) });
const admin = await (await request("/api/session", { headers })).json();
assert.equal(admin.tier, "admin");
assert.equal(admin.sid, guest.sid);
console.log("Verified a new guest session, its Convex token and local administrator sign-in.");
