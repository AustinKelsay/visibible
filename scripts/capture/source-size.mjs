import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

let lines = 0;
let bytes = 0;
for (const root of ["src", "convex"]) {
  for (const name of readdirSync(root, { recursive: true })) {
    const path = root + "/" + name;
    if (!/\.(?:[cm]?[tj]sx?|css)$/.test(name) || /convex\/_generated|__tests__|\.(test|spec)\./.test(path)) continue;
    const source = readFileSync(path);
    bytes += source.length;
    lines += source.toString().split(/\r?\n/).length - Number(source.at(-1) === 10 || !source.length);
  }
}
console.log({ lines, bytes });
assert.ok(lines < 30000, "App source target is under 30,000 lines");
