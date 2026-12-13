import { NextResponse } from "next/server";
import { z } from "zod";
import { BOOK_BY_SLUG, type BibleBook } from "@/data/bible-structure";
import { getConvexClient, getConvexServerSecret } from "@/lib/convex-client";
import { getClientIp, hashIp } from "@/lib/session";
import { SHARED_STYLES } from "@/lib/work-preparation";
import {
  createRequestObservabilityContext, elapsedMs, emitMetric, logApiFailure, logInfo,
  logWarn, type RequestObservabilityContext,
} from "@/lib/observability";
import { api } from "../../convex/_generated/api";

export const PUBLIC_DISCOVERY_CACHE_CONTROL = "public, s-maxage=300, stale-while-revalidate=3600";
export const PUBLIC_CONTENT_CACHE_CONTROL = "public, s-maxage=60, stale-while-revalidate=300";
export const publicImageHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().trim().min(1).optional(),
});

/** The art styles the public API knows, in the library's order; `classical` is what historical images read as. */
export const PUBLIC_ART_STYLE_IDS: readonly string[] = SHARED_STYLES.styles.map((style) => style.id);
export const DEFAULT_PUBLIC_ART_STYLE = "classical";

/** Optional `?style=` filter: omitted returns every style; an unknown value is a 400, never silently all styles. */
export const publicStyleQuerySchema = z.object({
  style: z.string().trim().min(1).refine((value) => PUBLIC_ART_STYLE_IDS.includes(value), {
    message: `Unknown art style. Supported styles: ${PUBLIC_ART_STYLE_IDS.join(", ")}.`,
  }).optional(),
});

export type PublicStyleFilter = { artStyle?: string };

export function parsePublicStyleFilter(request: Request): { ok: true; filter: PublicStyleFilter } | { ok: false; message: string } {
  const parsed = publicStyleQuerySchema.safeParse({ style: new URL(request.url).searchParams.get("style") ?? undefined });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message || "Invalid style parameter." };
  return { ok: true, filter: parsed.data.style ? { artStyle: parsed.data.style } : {} };
}

export interface PublicVerseLocation { book: BibleBook; chapter: number; verse: number; }
export interface PublicImageRecord {
  id: string; imageUrl: string; reference?: string; pageUrl: string; model?: string;
  artStyle: string; translationId?: string; aspectRatio?: string; imageMimeType?: string; imageWidth?: number;
  imageHeight?: number; createdAt?: number;
}

type PublicImageRecordInput = {
  id: string; imageUrl?: string | null; reference?: string | null; model?: string | null; artStyle?: string | null;
  translationId?: string | null; aspectRatio?: string | null; imageMimeType?: string | null; imageWidth?: number | null;
  imageHeight?: number | null; createdAt?: number | null; [key: string]: unknown;
};

type PublicApiResponseOptions = { status?: number; cacheControl?: string; };
type PublicApiErrorResponseOptions = PublicApiResponseOptions & { message?: string; retryAfter?: number; };
type PublicRateLimitEndpoint = "public-images-discovery" | "public-images-verse" | "public-images-history" | "public-images-chapter";
type PublicApiRequestOutcome = "success" | "not_found" | "rate_limited" | "service_unavailable" | "error";
type ConvexLikeClient = NonNullable<ReturnType<typeof getConvexClient>>;

export async function queryPublicApiIndex(convex: ConvexLikeClient, serverSecret: string) {
  return convex.query(api.verseImages.getPublicApiIndex, { serverSecret });
}

export async function queryPublicBooksWithImages(convex: ConvexLikeClient, serverSecret: string, filter: PublicStyleFilter = {}) {
  return convex.query(api.verseImages.getPublicBooksWithImages, { serverSecret, ...filter });
}

export async function queryPublicChaptersWithImages(
  convex: ConvexLikeClient, serverSecret: string, book: string, chapterCount: number, filter: PublicStyleFilter = {}) {
  return convex.query(api.verseImages.getPublicChaptersWithImages, { book, chapterCount, serverSecret,...filter });
}

export async function queryPublicVerseLatestImage(
  convex: ConvexLikeClient, serverSecret: string, verseId: string, filter: PublicStyleFilter = {}) {
  return convex.query(api.verseImages.getPublicVerseLatestImage, { verseId, serverSecret,...filter });
}

export async function queryPublicVerseImagesPaginated(
  convex: ConvexLikeClient, serverSecret: string, verseId: string, cursor: string | null, limit: number,
  filter: PublicStyleFilter = {}) {
  return convex.query(api.verseImages.listPublicVerseImagesPaginated, {
    verseId,
    paginationOpts: { cursor, numItems: limit },
    serverSecret,
    ...filter,
  });
}

export async function queryPublicChapterLatestImages(
  convex: ConvexLikeClient, serverSecret: string, verseIds: string[], filter: PublicStyleFilter = {}) {
  return convex.query(api.verseImages.getPublicChapterLatestImages, { verseIds, serverSecret,...filter });
}

export function getPublicBook(bookSlug: string): BibleBook | null { return BOOK_BY_SLUG[bookSlug.toLowerCase()] ?? null; }

export function getPublicVerseLocation(bookSlug: string, chapterValue: string, verseValue: string): PublicVerseLocation | null {
  const book = getPublicBook(bookSlug);
  if (!book) return null;
  const chapter = Number.parseInt(chapterValue, 10);
  const verse = Number.parseInt(verseValue, 10);
  if (!Number.isInteger(chapter) || !Number.isInteger(verse)) return null;
  if (chapter < 1 || chapter > book.chapters.length) return null;
  if (verse < 1 || verse > book.chapters[chapter - 1]) return null;
  return { book, chapter, verse };
}

export function getPublicChapterLocation(bookSlug: string, chapterValue: string): { book: BibleBook; chapter: number } | null {
  const book = getPublicBook(bookSlug);
  if (!book) return null;
  const chapter = Number.parseInt(chapterValue, 10);
  if (!Number.isInteger(chapter) || chapter < 1 || chapter > book.chapters.length) return null;
  return { book, chapter };
}

export function buildPublicVerseReference(location: PublicVerseLocation): string {
  return `${location.book.name} ${location.chapter}:${location.verse}`;
}

export function buildPublicVersePageUrl(
  request: Request,
  location: Pick<PublicVerseLocation, "book" | "chapter" | "verse">): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (!configured && process.env.NODE_ENV === "production") throw new Error("NEXT_PUBLIC_APP_URL is required in production");
  const appBaseUrl = (configured || new URL(request.url).origin).replace(/\/+$/, "");
  return `${appBaseUrl}/${location.book.slug}/${location.chapter}/${location.verse}`;
}

export function buildPublicVerseHistoryUrl(
  request: Request,
  location: Pick<PublicVerseLocation, "book" | "chapter" | "verse">): string {
  const apiBaseUrl = new URL(request.url).origin;
  return `${apiBaseUrl}/api/public/images/verses/${location.book.slug}/${location.chapter}/${location.verse}/images`;
}

export function buildPublicChapterUrlTemplate(request: Request, bookSlug: string): string {
  return `${new URL(request.url).origin}/api/public/images/chapters/${bookSlug}/{chapter}`;
}

export function buildPublicBookChaptersUrl(request: Request, bookSlug: string): string {
  return `${new URL(request.url).origin}/api/public/images/books/${bookSlug}/chapters`;
}

export function buildPublicImageRecord(record: PublicImageRecordInput, pageUrl: string) : PublicImageRecord {
  if (!record.imageUrl) throw new Error("Public image record is missing imageUrl.");
  const publicImage: PublicImageRecord = {
    id: record.id,
    imageUrl: record.imageUrl,
    pageUrl,
    artStyle: record.artStyle || DEFAULT_PUBLIC_ART_STYLE,
  };
  if (record.reference) publicImage.reference = record.reference;
  if (record.model) publicImage.model = record.model;
  if (record.translationId) publicImage.translationId = record.translationId;
  if (record.aspectRatio) publicImage.aspectRatio = record.aspectRatio;
  if (record.imageMimeType) publicImage.imageMimeType = record.imageMimeType;
  if (typeof record.imageWidth === "number") publicImage.imageWidth = record.imageWidth;
  if (typeof record.imageHeight === "number") publicImage.imageHeight = record.imageHeight;
  if (typeof record.createdAt === "number") publicImage.createdAt = record.createdAt;
  return publicImage;
}

export function buildPublicVersePayload(request: Request, location: PublicVerseLocation
): { book: string; bookName: string; chapter: number; verse: number; reference: string; pageUrl: string; historyUrl: string; } {
  return {
    book: location.book.slug,
    bookName: location.book.name,
    chapter: location.chapter,
    verse: location.verse,
    reference: buildPublicVerseReference(location),
    pageUrl: buildPublicVersePageUrl(request, location),
    historyUrl: buildPublicVerseHistoryUrl(request, location),
  };
}

export function createPublicApiContext(request: Request, route: string): RequestObservabilityContext {
  return createRequestObservabilityContext(request, route);
}

export function trackPublicApiRequest(args: {
  context: RequestObservabilityContext; endpoint: PublicRateLimitEndpoint; statusCode: number; outcome: PublicApiRequestOutcome;
}): void {
  emitMetric("public_api_requests_total", {
    route: args.context.route, endpoint: args.endpoint, status: args.statusCode, outcome: args.outcome,
  });
  logInfo("public_api.request", {
    route: args.context.route, method: args.context.method, requestId: args.context.requestId, endpoint: args.endpoint,
    statusCode: args.statusCode, outcome: args.outcome, durationMs: elapsedMs(args.context),
  });
}

export async function getPublicApiServices(): Promise<{ convex: ConvexLikeClient | null; serverSecret: string | null; }> {
  const convex = getConvexClient();
  if (!convex) return { convex: null, serverSecret: null };
  try {
    return { convex, serverSecret: getConvexServerSecret() };
  } catch {
    return { convex: null, serverSecret: null };
  }
}

export function jsonPublic<T>(data: T, options: PublicApiResponseOptions = {}): NextResponse<{ data: T }> {
  return withPublicApiHeaders(NextResponse.json({ data }, { status: options.status ?? 200 }), options.cacheControl);
}

export function jsonPublicError(error: string, options: PublicApiErrorResponseOptions
): NextResponse<{ error: string; message?: string }> {
  const response = NextResponse.json(
    { error,...(options.message ? { message: options.message } : {}) },
    { status: options.status ?? 500 });
  if (options.retryAfter !== undefined) response.headers.set("Retry-After", String(options.retryAfter));
  return withPublicApiHeaders(response, options.cacheControl);
}

export function publicApiOptionsResponse(cacheControl = "public, max-age=300"): NextResponse {
  return withPublicApiHeaders(new NextResponse(null, { status: 204 }), cacheControl);
}

export function withPublicApiHeaders<T extends Response>(response: T, cacheControl?: string): T {
  response.headers.set("Access-Control-Allow-Origin", "*");
  response.headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  response.headers.set("Access-Control-Allow-Headers", "Content-Type, X-Request-Id");
  if (cacheControl) response.headers.set("Cache-Control", cacheControl);
  return response;
}

export async function enforcePublicRateLimit(args: {
  request: Request; route: string; endpoint: PublicRateLimitEndpoint; convex: ConvexLikeClient; serverSecret: string;
  context: RequestObservabilityContext;
}): Promise<
  { allowed: true } | { allowed: false; response: NextResponse<{ error: string; message?: string }> }
> {
  const ipHash = await hashIp(getClientIp(args.request));
  const rateLimitResult = await args.convex.mutation(api.rateLimit.checkRateLimit, {
    identifier: ipHash, endpoint: args.endpoint, serverSecret: args.serverSecret,
  });
  if (rateLimitResult.allowed) return { allowed: true };
  emitMetric("api_rate_limit_blocks_total", { route: args.route, endpoint: args.endpoint });
  logWarn("api.rate_limited", { route: args.route, requestId: args.context.requestId, retryAfter: rateLimitResult.retryAfter });
  trackPublicApiRequest({ context: args.context, endpoint: args.endpoint, statusCode: 429, outcome: "rate_limited" });
  return {
    allowed: false,
    response: jsonPublicError("Rate limit exceeded", {
      status: 429,
      message: "Too many public image API requests. Please try again later.",
      retryAfter: rateLimitResult.retryAfter, cacheControl: "no-store",
    }),
  };
}

export function serviceUnavailableResponse(args?: {
  context?: RequestObservabilityContext; endpoint?: PublicRateLimitEndpoint;
}): NextResponse<{ error: string; message?: string }> {
  if (args?.context && args.endpoint) {
    trackPublicApiRequest({ context: args.context, endpoint: args.endpoint, statusCode: 503, outcome: "service_unavailable" });
  }
  return jsonPublicError("Service unavailable", {
    status: 503, message: "Public image API is temporarily unavailable.", cacheControl: "no-store",
  });
}

export function handlePublicApiFailure(args: {
  context: RequestObservabilityContext; endpoint: PublicRateLimitEndpoint; stage: string; error: unknown;
}): NextResponse<{ error: string; message?: string }> {
  trackPublicApiRequest({ context: args.context, endpoint: args.endpoint, statusCode: 500, outcome: "error" });
  logApiFailure({ context: args.context, stage: args.stage, error: args.error, statusCode: 500 });
  return jsonPublicError("Internal server error", {
    status: 500, message: "Failed to serve the public image API request.", cacheControl: "no-store",
  });
}

export function imageOptions() { return publicApiOptionsResponse(); }

/** Common HTTP policy for the six read-only image endpoints. */
export function imageRequest(request: Request, route: string, endpoint: PublicRateLimitEndpoint, stage: string) {
  const context = createPublicApiContext(request, route);
  const cacheControl = endpoint === "public-images-discovery" ? PUBLIC_DISCOVERY_CACHE_CONTROL : PUBLIC_CONTENT_CACHE_CONTROL;
  function notFound(message: string) {
    trackPublicApiRequest({ context, endpoint, statusCode: 404, outcome: "not_found" });
    return jsonPublicError("Not found", { status: 404, message, cacheControl });
  }
  function badRequest(message: string) {
    trackPublicApiRequest({ context, endpoint, statusCode: 400, outcome: "error" });
    return jsonPublicError("Bad request", { status: 400, message, cacheControl: "no-store" });
  }
  async function read(load: string | ((client: ConvexLikeClient, secret: string, filter: PublicStyleFilter) => Promise<object>)) {
    const style = route === "/api/public/images" ? { ok: true as const, filter: {} } : parsePublicStyleFilter(request);
    if (!style.ok) return badRequest(style.message);
    const { convex, serverSecret } = await getPublicApiServices();
    if (!convex || !serverSecret) return serviceUnavailableResponse({ context, endpoint });
    try {
      // Latest-verse requests have historically checked style and service availability before the address.
      if (typeof load === "string") return notFound(load);
      const limit = await enforcePublicRateLimit({ request, route, endpoint, convex, serverSecret, context });
      if (!limit.allowed) return limit.response;
      const data = await load(convex, serverSecret, style.filter);
      if (data instanceof Response) return data;
      const response = jsonPublic({ ...style.filter, ...data }, { cacheControl });
      trackPublicApiRequest({ context, endpoint, statusCode: 200, outcome: "success" });
      return response;
    } catch (error) {
      return handlePublicApiFailure({ context, endpoint, stage, error });
    }
  }
  return { notFound, badRequest, read };
}
