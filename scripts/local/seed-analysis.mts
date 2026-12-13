import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { loadWorkInputs } from "@/lib/engine/work-inputs";

const env = parseEnv(readFileSync(".env.local", "utf8"));
assert.equal(env.NEXT_PUBLIC_CONVEX_URL, "http://127.0.0.1:3390");
assert.match(env.CONVEX_DEPLOYMENT ?? "", /^anonymous:/);
assert.ok(env.CONVEX_SERVER_SECRET);
const serverSecret = env.CONVEX_SERVER_SECRET;
const convex = new ConvexHttpClient(env.NEXT_PUBLIC_CONVEX_URL);

const workId = "bible-web";
const inputs = await loadWorkInputs(workId);
const status = await convex.query(api.analysis.getWorkStatus, { workId });
if (status.ready && status.workVersion === inputs.workVersion && status.briefVersion === inputs.briefVersion) {
  console.log(`Local ${workId} analysis is already active (generation ${status.activeGeneration}).`);
  process.exit(0);
}

const snapshotPath = "llm/releases/2026-11-10-lean-snapshot/snapshot.json";
const refDir = "evals/images/runs/2026-11-10-lean-snapshot/references";
const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as {
  works: Record<string, {
    records: Record<string, { kind: "entry" | "section" | "moment"; recordId: string; payload: unknown; inputs?: Array<{ kind: string; recordId: string; version: string }> }>;
    references: Record<string, { storageId: string; inputs: Array<{ kind: string; recordId: string; version: string }>; pinned?: boolean } | null>;
  }>;
};
const workSnap = snapshot.works[workId];
assert.ok(workSnap, `Missing ${workId} in ${snapshotPath}`);

await convex.mutation(api.analysis.registerWork, {
  serverSecret, workId, workVersion: inputs.workVersion, briefVersion: inputs.briefVersion,
});
const { generation } = await convex.mutation(api.analysis.stageGeneration, {
  serverSecret, workId, workVersion: inputs.workVersion, briefVersion: inputs.briefVersion, note: "Local snapshot seed",
});

// Stage entries, then sections, then moments so section existence checks pass.
const order = { entry: 0, section: 1, moment: 2 } as const;
const records = Object.values(workSnap.records).sort((a, b) => order[a.kind] - order[b.kind]);
for (let i = 0; i < records.length; i += 40) {
  const batch = records.slice(i, i + 40).map((r) => ({
    kind: r.kind,
    recordId: r.recordId,
    payload: r.payload as never,
    inputs: r.inputs ?? [],
  }));
  await convex.mutation(api.analysis.putRecords, { serverSecret, workId, generation, records: batch });
}

const uploaded = new Map<string, Id<"_storage">>();
let refsImported = 0;
for (const [key, ref] of Object.entries(workSnap.references)) {
  if (!ref) continue;
  const sep = key.indexOf(":");
  const kind = key.slice(0, sep) as "sheet" | "styleReference";
  const recordId = key.slice(sep + 1);
  let storageId = uploaded.get(ref.storageId);
  if (!storageId) {
    const filePath = path.join(refDir, `${ref.storageId}.jpg`);
    if (!existsSync(filePath)) continue;
    const base64 = readFileSync(filePath).toString("base64");
    const stored = await convex.action(api.analysis.storeReferenceBlob, {
      serverSecret, base64, mimeType: "image/jpeg",
    });
    storageId = stored.storageId;
    uploaded.set(ref.storageId, storageId);
  }
  await convex.mutation(api.analysis.putReference, {
    serverSecret, workId, kind, recordId, storageId, inputs: ref.inputs,
  });
  await convex.mutation(api.analysis.pinReference, { serverSecret, workId, kind, recordId, pinned: true });
  refsImported++;
}

await convex.mutation(api.analysis.activateGeneration, { serverSecret, workId, generation });
console.log(`Seeded ${workId} analysis generation ${generation}: ${records.length} records, ${uploaded.size} blobs, ${refsImported} references.`);
