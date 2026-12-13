// Rebuild the two recorded requests locally. The ledger redacts references by hash.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const baseline = "llm/releases/v2-ultra";
const run = execFileSync(process.execPath, ["--import", "tsx", "scripts/evals/lean.mts", "run",
  "--run", "v2-ultra", "--offline", "--provider", "gemini"], { encoding: "utf8" });
const { outDir, outcomes, blocked } = JSON.parse(run.trim().split("\n").at(-1));
assert.equal(blocked, null);
assert.deepEqual(outcomes, { image: 2 });
const rows = (dir, name) => readFileSync(join(dir, name + ".ndjson"), "utf8").trim().split("\n").map(line => JSON.parse(line));
const current = rows(outDir, "provider");
const original = rows(baseline, "provider");
assert.equal(current.length, 2);
for (const row of rows(baseline, "results")) {
  const recorded = original.find(entry => entry.phase === row.key);
  const replay = current.find(entry => entry.phase === row.key);
  assert.deepEqual(replay.request, recorded.request, row.key + " must match the recorded Gemini request");
  const image = row.attempts[row.chosen - 1];
  const bytes = readFileSync(image.file);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), image.sha256);
  const data = recorded.response.candidates[0].content.parts.find(part => part.inlineData).inlineData.data;
  const encoded = bytes.toString("base64");
  assert.equal(data, "[opaque sha256 " + createHash("sha256").update(encoded).digest("hex") + " chars " + encoded.length + "]");
  console.log(row.key, "matched prompt, settings, reference hashes and original image.");
}
