import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { getFunctionName, type FunctionReference } from "convex/server";
import schema from "../../../../convex/schema";
import { api, internal } from "../../../../convex/_generated/api";
import { modules } from "../../../../tests/convex/modules";
import { testDepiction } from "../../../../tests/fixtures/depiction";
import { createGenericEngine } from "../generation";
import type { ConvexClient, GenericGenerationInput } from "../dispatch";
import type { WorkInputs } from "../work-inputs";
import { createWorkReader } from "../../work-input";
import { SHARED_STYLES, type WorkBrief } from "../../work-preparation";
import { createRequestObservabilityContext } from "../../observability";
import { DEFAULT_IMAGE_MODEL } from "../../image-models";
import { imageModelFixture } from "../../../app/api/__tests__/shared/image-model-fixtures";

const fetchImageModelsMock = vi.fn(async () => ({
  models: [imageModelFixture(DEFAULT_IMAGE_MODEL)],
}));

vi.mock("../../image-models", async () => ({
  ...(await vi.importActual<typeof import("../../image-models")>("../../image-models")),
  fetchImageModels: (...args: unknown[]) => fetchImageModelsMock(...(args as [])),
}));

const SECRET = "gemini-fallback-test-secret";
const BASE_NOW = Date.parse("2026-12-13T18:00:00Z");

const workBrief: WorkBrief = {
  schemaVersion: 1,
  workId: "bible-web",
  tone: "Reverent and grounded.",
  depictionRules: [{ text: "Use symbolic light for divine action." }],
  eras: [{ id: "primeval", label: "Primeval", people: "The first people.", dress: "Simple wraps.", buildingsAndObjects: "Wild land and rivers.", technology: "None." }],
  styleIds: ["classical", "watercolor", "icon"],
};

function makeWorkInputs(): WorkInputs {
  const work = createWorkReader({
    schemaVersion: 1,
    id: "bible-web",
    title: "The Holy Bible",
    author: "Various",
    language: "en",
    referenceText: { name: "World English Bible", source: "https://ebible.org", credit: "Public domain", sha256: "0".repeat(64) },
    levels: ["Book", "Chapter", "Verse"],
    referenceFormats: { Chapter: "{Book} {Chapter}:{Verse}" },
    momentMode: "unit",
    divisions: [{
      key: "genesis",
      label: "Genesis",
      level: "Book",
      divisions: [{
        key: "1",
        label: "1",
        level: "Chapter",
        units: [{ number: 1, text: "In the beginning God created the heavens and the earth." }],
      }],
    }],
  });
  return {
    work,
    brief: workBrief,
    depiction: testDepiction("bible-web"),
    styles: Object.fromEntries(SHARED_STYLES.styles.map((style) => [style.id, { style, version: `sv-${style.id}` }])),
    workVersion: "wv-1",
    briefVersion: "bv-1",
  };
}

function geminiSuccessResponse(promptTokens = 1000, imageTokens = 1120) {
  return new Response(JSON.stringify({
    responseId: "gem-resp-1",
    candidates: [{
      content: { parts: [{ inlineData: { mimeType: "image/jpeg", data: Buffer.from("gemini-jpeg").toString("base64") } }] },
    }],
    usageMetadata: {
      promptTokenCount: promptTokens,
      candidatesTokenCount: imageTokens,
      candidatesTokensDetails: [{ modality: "IMAGE", tokenCount: imageTokens }],
    },
  }), { status: 200, headers: { "Content-Type": "application/json" } });
}

function openRouterSuccessResponse(cost = 0.04) {
  return new Response(JSON.stringify({
    id: "or-resp-1",
    choices: [{
      message: {
        images: [{ image_url: { url: `data:image/jpeg;base64,${Buffer.from("openrouter-jpeg").toString("base64")}` } }],
      },
    }],
    usage: { cost },
  }), { status: 200, headers: { "Content-Type": "application/json" } });
}

async function setupHarness(opts?: { failBudgetReserve?: boolean }) {
  const db = convexTest(schema, modules);
  await db.mutation(api.analysis.registerWork, { serverSecret: SECRET, workId: "bible-web", workVersion: "wv-1", briefVersion: "bv-1" });
  const { generation } = await db.mutation(api.analysis.stageGeneration, { serverSecret: SECRET, workId: "bible-web", workVersion: "wv-1", briefVersion: "bv-1" });
  await db.mutation(api.analysis.putRecords, {
    serverSecret: SECRET,
    workId: "bible-web",
    generation,
    records: [
      { kind: "entry", recordId: "god", payload: { kind: "entry", name: "God", entryKind: "character", hasForm: false, stages: [{ id: "main", text: "Light only." }] } },
      { kind: "section", recordId: "genesis-1-1", payload: { kind: "section", title: "Creation", firstUnit: "genesis-1-1", lastUnit: "genesis-1-1", era: "primeval", cast: [{ entryId: "god", stageId: "main" }] } },
      { kind: "moment", recordId: "genesis-1-1", payload: { kind: "moment", sectionId: "genesis-1-1", firstUnit: "genesis-1-1", lastUnit: "genesis-1-1" } },
    ],
  });
  await db.mutation(api.analysis.activateGeneration, { serverSecret: SECRET, workId: "bible-web", generation });

  const recordedCostEvents: Array<Record<string, unknown>> = [];
  let credits = 500;

  const convex = {
    query: async (fn: FunctionReference<"query">, args: Record<string, unknown>) =>
      db.query(fn as never, args as never),
    mutation: async (fn: FunctionReference<"mutation">, args: Record<string, unknown>) => {
      const name = getFunctionName(fn);
      if (opts?.failBudgetReserve && name === "geminiBudget:reserve") {
        throw new Error("Convex transient outage");
      }
      if (name === "modelStats:recordGeneration") return null;
      return db.mutation(fn as never, args as never);
    },
    action: async (fn: FunctionReference<"action">, args: Record<string, unknown>) => {
      const name = getFunctionName(fn);
      if (name === "sessions:reserveCredits") {
        credits -= Number(args.amount);
        return { success: true, newBalance: credits };
      }
      if (name === "sessions:deductCredits") {
        const diff = Number(args.amount) - Number(args.actualAmount);
        credits += diff;
        return { success: true, newBalance: credits };
      }
      if (name === "sessions:releaseReservation") {
        return { success: true, newBalance: credits };
      }
      if (name === "costs:quoteUsdCost") {
        const usd = Number(args.usd);
        const billedUsd = usd * 1.25;
        return { providerUsd: usd, billedUsd, credits: Math.max(1, Math.ceil(billedUsd / 0.01)) };
      }
      if (name === "costs:recordImageCostEvent") {
        recordedCostEvents.push(args);
        return { trackedCredits: args.actualCreditsCost };
      }
      if (name === "costs:enqueueImageCostEventOutbox") return { enqueued: true };
      if (name === "verseImages:saveImage") {
        const storageId = await db.run((ctx) => ctx.storage.store(new Blob([String(args.imageUrl)], { type: "image/jpeg" })));
        const id = await db.mutation(internal.verseImages.saveImageWithStorage, {
          verseId: String(args.verseId),
          storageId,
          model: String(args.model),
          generationId: String(args.generationId),
          reference: String(args.reference),
          verseText: String(args.verseText),
          translationId: String(args.translationId),
          engine: "generic",
          artStyleId: String(args.artStyleId),
        });
        return { success: true, type: "storage", id };
      }
      return null;
    },
  } as unknown as ConvexClient;

  const makeInput = (
    requestId: string,
    overrides?: Partial<GenericGenerationInput["runtime"]>,
  ): GenericGenerationInput => ({
    requestId,
    sid: "guest-session",
    isOwner: false,
    verseId: "genesis-1-1",
    reference: "Genesis 1:1",
    translationId: "web",
    styleId: "classical",
    aspectRatio: "16:9",
    resolution: "1K",
    workId: "bible-web",
    readiness: { activeGeneration: generation, workVersion: "wv-1", briefVersion: "bv-1" },
    session: { credits, dailySpendUsd: 0, dailySpendLimitUsd: 5 },
    inputFingerprint: `fp-${requestId}`,
    generationNumber: 1,
    automatic: true,
    runtime: {
      convex,
      serverSecret: SECRET,
      openRouterApiKey: "or-live-key",
      geminiApiKey: "gemini-ultra-key",
      geminiMonthlyBudgetUsd: 90,
      requestContext: createRequestObservabilityContext(new Request("https://visibible.com/api/generate-image"), "/api/generate-image"),
      ...overrides,
    },
  });

  return { db, convex, makeInput, recordedCostEvents };
}

describe("Gemini-first image routing with OpenRouter fallback", () => {
  let currentNow = BASE_NOW;

  beforeEach(() => {
    process.env.CONVEX_SERVER_SECRET = SECRET;
    currentNow = BASE_NOW;
    vi.useFakeTimers();
    vi.setSystemTime(BASE_NOW);
    fetchImageModelsMock.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses direct Google Gemini first when under monthly cap and settles actual USD spend", async () => {
    const { db, makeInput, recordedCostEvents } = await setupHarness();
    const calls: string[] = [];
    const engine = createGenericEngine({
      loadInputs: async () => makeWorkInputs(),
      makeThumbnail: async () => "data:image/webp;base64,thumb",
      now: () => currentNow,
      sleep: async () => {},
      fetch: async (url) => {
        calls.push(url);
        if (url.includes("generativelanguage.googleapis.com")) return geminiSuccessResponse(1000, 1120);
        throw new Error(`Unexpected URL: ${url}`);
      },
    });

    const outcome = await engine.execute(makeInput("req-gemini-ok"));
    expect(outcome.kind).toBe("response");
    if (outcome.kind === "response") {
      expect(outcome.status).toBe(200);
      expect(outcome.body.providerRequestId).toBe("gem-resp-1");
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("generativelanguage.googleapis.com");
    expect(fetchImageModelsMock).toHaveBeenCalledWith("or-live-key");

    const report = await db.query(api.geminiBudget.report, { serverSecret: SECRET });
    expect(report).toMatchObject({
      month: "2026-12",
      images: 1,
      spentUsd: expect.closeTo(1000 * 1.5e-6 + 1120 * 30e-6, 9),
    });
    expect(recordedCostEvents[0]?.providerRoute).toBe("gemini-direct");
  });

  it("routes straight to OpenRouter once the monthly Gemini cap is reached", async () => {
    const { db, makeInput, recordedCostEvents } = await setupHarness();
    // Pre-fill monthly spend to $89.99 against a $90 cap.
    await db.mutation(api.geminiBudget.reserve, {
      generationId: "prior-month-usage",
      estimatedCostUsd: 89.99,
      monthlyBudgetUsd: 90,
      serverSecret: SECRET,
    });

    const calls: string[] = [];
    const engine = createGenericEngine({
      loadInputs: async () => makeWorkInputs(),
      makeThumbnail: async () => "data:image/webp;base64,thumb",
      now: () => currentNow,
      sleep: async () => {},
      fetch: async (url) => {
        calls.push(url);
        if (url.includes("openrouter.ai")) return openRouterSuccessResponse(0.04);
        throw new Error(`Should not have called Gemini when over cap: ${url}`);
      },
    });

    const outcome = await engine.execute(makeInput("req-over-cap"));
    expect(outcome.kind).toBe("response");
    if (outcome.kind === "response") {
      expect(outcome.status).toBe(200);
      expect(outcome.body.providerRequestId).toBe("or-resp-1");
    }
    expect(calls).toEqual(["https://openrouter.ai/api/v1/chat/completions"]);
    expect(recordedCostEvents[0]?.providerRoute).toBe("openrouter");
  });

  it("falls back immediately to OpenRouter on Google 429, cools down, and resumes after cooldown", async () => {
    const { db, makeInput, recordedCostEvents } = await setupHarness();
    const calls: string[] = [];
    let geminiReturns429 = true;

    const engine = createGenericEngine({
      loadInputs: async () => makeWorkInputs(),
      makeThumbnail: async () => "data:image/webp;base64,thumb",
      now: () => currentNow,
      sleep: async () => {},
      fetch: async (url) => {
        calls.push(url);
        if (url.includes("generativelanguage.googleapis.com")) {
          if (geminiReturns429) {
            return new Response(JSON.stringify({ error: { message: "Resource exhausted" } }), {
              status: 429,
              headers: { "Content-Type": "application/json", "Retry-After": "45" },
            });
          }
          return geminiSuccessResponse();
        }
        return openRouterSuccessResponse(0.04);
      },
    });

    // 1st request: hits Gemini -> 429 -> immediately falls back to OpenRouter on the same request.
    const first = await engine.execute(makeInput("req-429-fallback"));
    expect(first.kind).toBe("response");
    if (first.kind === "response") expect(first.status).toBe(200);
    expect(calls).toEqual([
      expect.stringContaining("generativelanguage.googleapis.com"),
      "https://openrouter.ai/api/v1/chat/completions",
    ]);
    expect(recordedCostEvents[0]?.providerRoute).toBe("openrouter");

    // Monthly spend was returned and cooldown set for 45s.
    const duringCooldown = await db.query(api.geminiBudget.report, { serverSecret: SECRET });
    expect(duringCooldown).toMatchObject({ spentUsd: 0, images: 0, cooldownUntil: BASE_NOW + 45_000, lastFallbackReason: "http_429" });

    // 2nd request during cooldown: skips Gemini entirely and goes straight to OpenRouter.
    calls.length = 0;
    const second = await engine.execute(makeInput("req-during-cooldown"));
    expect(second.kind).toBe("response");
    if (second.kind === "response") expect(second.status).toBe(200);
    expect(calls).toEqual(["https://openrouter.ai/api/v1/chat/completions"]);

    // 3rd request after cooldown expires: resumes Gemini direct!
    geminiReturns429 = false;
    currentNow = BASE_NOW + 46_000;
    vi.setSystemTime(currentNow);
    calls.length = 0;
    const third = await engine.execute(makeInput("req-after-cooldown"));
    expect(third.kind).toBe("response");
    if (third.kind === "response") expect(third.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("generativelanguage.googleapis.com");
    expect(recordedCostEvents[2]?.providerRoute).toBe("gemini-direct");
  });

  it("falls back to OpenRouter with a 5-minute cooldown on Google 403/5xx errors", async () => {
    const { db, makeInput } = await setupHarness();
    const calls: string[] = [];
    const engine = createGenericEngine({
      loadInputs: async () => makeWorkInputs(),
      makeThumbnail: async () => "data:image/webp;base64,thumb",
      now: () => currentNow,
      sleep: async () => {},
      fetch: async (url) => {
        calls.push(url);
        if (url.includes("generativelanguage.googleapis.com")) {
          return new Response(JSON.stringify({ error: { message: "Billing disabled" } }), { status: 403 });
        }
        return openRouterSuccessResponse(0.04);
      },
    });

    const outcome = await engine.execute(makeInput("req-403-fallback"));
    expect(outcome.kind).toBe("response");
    if (outcome.kind === "response") expect(outcome.status).toBe(200);
    expect(calls).toHaveLength(2);
    const report = await db.query(api.geminiBudget.report, { serverSecret: SECRET });
    expect(report).toMatchObject({ spentUsd: 0, images: 0, cooldownUntil: BASE_NOW + 300_000, lastFallbackReason: "http_403" });
  });

  it("stays on OpenRouter when both keys exist but GEMINI_MONTHLY_BUDGET_USD is unset", async () => {
    const { makeInput } = await setupHarness();
    const calls: string[] = [];
    const engine = createGenericEngine({
      loadInputs: async () => makeWorkInputs(),
      makeThumbnail: async () => "data:image/webp;base64,thumb",
      now: () => currentNow,
      sleep: async () => {},
      fetch: async (url) => {
        calls.push(url);
        return openRouterSuccessResponse(0.04);
      },
    });

    const outcome = await engine.execute(makeInput("req-no-budget", { geminiMonthlyBudgetUsd: undefined }));
    expect(outcome.kind).toBe("response");
    if (outcome.kind === "response") expect(outcome.status).toBe(200);
    expect(calls).toEqual(["https://openrouter.ai/api/v1/chat/completions"]);
  });

  it("fails open to OpenRouter if the Convex budget check throws", async () => {
    const { makeInput } = await setupHarness({ failBudgetReserve: true });
    const calls: string[] = [];
    const engine = createGenericEngine({
      loadInputs: async () => makeWorkInputs(),
      makeThumbnail: async () => "data:image/webp;base64,thumb",
      now: () => currentNow,
      sleep: async () => {},
      fetch: async (url) => {
        calls.push(url);
        return openRouterSuccessResponse(0.04);
      },
    });

    const outcome = await engine.execute(makeInput("req-budget-outage"));
    expect(outcome.kind).toBe("response");
    if (outcome.kind === "response") expect(outcome.status).toBe(200);
    expect(calls).toEqual(["https://openrouter.ai/api/v1/chat/completions"]);
  });
});
