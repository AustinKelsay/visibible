/**
 * Image cost events no longer carry the scene planner's fields or a separate image price (ADR 0012). Since #401 no
 * server sends them, so the validators no longer know them.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { convexTest } from "convex-test";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import { modules } from "./modules";
import costSchema from "../../node_modules/neutral-cost/dist/component/schema.js";
const costModules = import.meta.glob("../../node_modules/neutral-cost/dist/component/**/*.js");

const event = {
  sid: "s", requestId: "r", generationId: "g", modelId: "google/gemini-nano-banana-2.1", verseId: "genesis-1-3", translationId: "web",
  styleProfileId: "classical", reference: "Genesis 1:3", aspectRatio: "16:9", resolution: "1K", usedFallbackEstimate: false,
  estimatedCreditsCost: 6, estimatedCostUsd: 0.06, reservationCreditsCost: 12, reservationCostUsd: 0.12, actualCreditsCost: 5, actualCostUsd: 0.05,
};

const SECRET = "test-server-secret-with-at-least-32-chars";
afterEach(() => vi.unstubAllEnvs());

describe("image cost event shape", () => {
  it("reports one cost when a timed-out direct write is delivered again through the outbox", async () => {
    vi.stubEnv("CONVEX_SERVER_SECRET", SECRET);
    const t = convexTest(schema, modules);
    t.registerComponent("neutralCost", costSchema, costModules);
    const request = { ...event, serverSecret: SECRET, openRouterUsageUsd: 0.04, durationMs: 900 };
    const first = await t.action(api.costs.recordImageCostEvent, request);
    expect(first).toMatchObject({ alreadyTracked: false, trackedBillableUsd: 0.05, trackedCredits: 5 });
    await t.action(api.costs.enqueueImageCostEventOutbox, { ...request, enqueueReason: "timeout" });
    const [pending] = await t.query(internal.costs.getPendingImageCostEventsInternal, { now: Date.now(), limit: 1 });
    expect(pending.payload).toEqual({ ...event, openRouterUsageUsd: 0.04, durationMs: 900 });
    expect(await t.action(internal.costs.processCostEventOutboxBatch, {})).toEqual({
      scanned: 1, processed: 0, skipped: 1, failed: 0,
    });
    expect(await t.action(api.costs.recordImageCostEvent, request)).toMatchObject({
      alreadyTracked: true, costRecordId: first.costRecordId, trackedCredits: 5,
    });
  });

  it("leaves the retired fields out when the server action forwards an event without them", async () => {
    vi.stubEnv("CONVEX_SERVER_SECRET", SECRET);
    const t = convexTest(schema, modules);
    await t.action(api.costs.enqueueImageCostEventOutbox, { ...event, serverSecret: SECRET });
    const [row] = await t.run((ctx) => ctx.db.query("costEventOutbox").collect());
    for (const field of ["scenePlannerUsed", "scenePlanFromCache", "imageCreditsCost", "imageCostUsd", "scenePlannerCredits", "scenePlannerCostUsd"]) {
      expect(row.payload).not.toHaveProperty(field);
    }
    expect(row.payload).toMatchObject({ actualCreditsCost: 5, requestId: "r" });
  });

  it("accepts an event without the retired fields and refuses one that still carries them", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.costs.enqueueImageCostEventOutboxInternal, { payload: event });
    await expect(t.mutation(internal.costs.enqueueImageCostEventOutboxInternal, {
      payload: { ...event, scenePlannerUsed: false } as typeof event,
    })).rejects.toThrow(/scenePlannerUsed/);
    expect(await t.run((ctx) => ctx.db.query("costEventOutbox").collect())).toHaveLength(1);
  });
});
