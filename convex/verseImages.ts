import { authenticatedGuest } from "./guestAuth";
import { action, internalMutation, internalQuery, mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { paginationOptsValidator, type OrderedQuery } from "convex/server";
import { internal } from "./_generated/api";
import { jsonToConvex, v } from "convex/values";
import { Id, type DataModel, type Doc } from "./_generated/dataModel";
import { validateServerSecret } from "./_helpers/auth";
import { summarizeGenerationSettlement } from "./sessions";
import { generationFields, generationProgress, imageFields, imageFileFields } from "./schema";
import { isOwnerOnlyWork } from "./lib/proseWorks";
import { PUBLIC_GENERIC_STYLE_IDS } from "../src/lib/engine/admission";
import { BOOK_BY_SLUG, type BibleBook } from "../src/data/bible-structure";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MiB hard cap per image
const MAX_THUMBNAIL_BYTES = 512 * 1024;
const MAX_IMPRESSIONS_PER_MINUTE = 300;
const ALLOWED_IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

class ImageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageValidationError";
  }
}

const assertAllowedMimeType = (mimeType?: string) => {
  if (!mimeType) throw new ImageValidationError("Image MIME type is missing");
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) throw new ImageValidationError(`Unsupported image MIME type: ${mimeType}`);
};

const assertByteSizeWithinLimit = (bytes: number, source: string, maxBytes = MAX_IMAGE_BYTES) => {
  if (!Number.isFinite(bytes) || bytes <= 0) throw new ImageValidationError(`Invalid image size from ${source}`);
  if (bytes > maxBytes) throw new ImageValidationError(`Image from ${source} exceeds ${maxBytes} byte limit`);
};

const getPublicStorageImageBaseUrl = () => {
  const baseUrl = process.env.NOSTR_IMAGE_BASE_URL || process.env.CONVEX_SITE_URL || process.env.CONVEX_CLOUD_URL;
  if (!baseUrl) return null;
  return baseUrl.replace(/\/+$/, "");
};

/** A saved picture's stable public address, served without a session (Nostr posts and video first frames use it). */
export const getPublicImageUrl = (image: { storageId?: Id<"_storage">; imageUrl?: string; }) => {
  if (image.storageId) {
    const baseUrl = getPublicStorageImageBaseUrl();
    if (baseUrl) return `${baseUrl}/image/${encodeURIComponent(image.storageId)}`;
  }
  if (image.imageUrl) return image.imageUrl;
  throw new Error("Verse image is missing a public image URL.");
};

/** The address of a picture's small copy, or null when it has none; readers then use the full picture (#444). */
const thumbnailUrlOf = async (ctx: QueryCtx, image: Pick<Doc<"verseImages">, "thumbnailStorageId">) =>
  image.thumbnailStorageId ? await ctx.storage.getUrl(image.thumbnailStorageId) : null;

// ---------------------------------------------------------------- art styles (#176)

const styleFilterArgs = { artStyle: v.optional(v.string()), otherStyles: v.optional(v.boolean()) } as const;
type StyleFilterArgs = { artStyle?: string; otherStyles?: boolean };
type StyleFilter = { artStyle: string; otherStyles: boolean };
const ART_STYLE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const DEFAULT_ART_STYLE_ID = "classical";

function normalizeStyleFilter(args: StyleFilterArgs): StyleFilter | null {
  if (args.artStyle === undefined) {
    if (args.otherStyles) throw new Error("otherStyles needs an artStyle to exclude");
    return null;
  }
  if (!ART_STYLE_ID.test(args.artStyle)) throw new Error("Invalid art style id");
  return { artStyle: args.artStyle, otherStyles: args.otherStyles === true };
}

export function artStyleOf(image: { artStyleId?: string }): string { return image.artStyleId ?? DEFAULT_ART_STYLE_ID; }

/** Apply the style selection inside the database read, so counts, existence checks and pages agree. */
function withStyleFilter<Q extends OrderedQuery<DataModel["verseImages"]>>(query: Q, filter: StyleFilter | null): Q {
  if (!filter) return query;
  return query.filter((q) => {
    const field = q.field("artStyleId");
    const isStyle = filter.artStyle === DEFAULT_ART_STYLE_ID
      ? q.or(q.eq(field, DEFAULT_ART_STYLE_ID), q.eq(field, undefined))
      : q.eq(field, filter.artStyle);
    return filter.otherStyles ? q.not(isStyle) : isStyle;
  }) as Q;
}

async function existsInVerseRange(ctx: QueryCtx, prefix: string, filter: StyleFilter | null): Promise<boolean> {
  const range = { gte: prefix, lt: `${prefix}~` };
  if (!filter || filter.otherStyles) {
    const hit = await withStyleFilter(ctx.db.query("verseImages")
      .withIndex("by_verse", (q) => q.gte("verseId", range.gte).lt("verseId", range.lt)), filter).first();
    return hit !== null;
  }
  const styleValues: Array<string | undefined> = filter.artStyle === DEFAULT_ART_STYLE_ID ? [undefined, DEFAULT_ART_STYLE_ID] : [filter.artStyle];
  for (const value of styleValues) {
    const hit = await ctx.db.query("verseImages")
      .withIndex("by_artStyle_verse", (q) => q.eq("artStyleId", value).gte("verseId", range.gte).lt("verseId", range.lt)).first();
    if (hit) return true;
  }
  return false;
}

function imageSourceFields(image: Pick<Doc<"verseImages">, "artStyleId" | "engine" | "provenance">) {
  return { artStyle: artStyleOf(image), engine: image.engine, requestTranslationId: image.provenance?.requestTranslationId };
}

const toPublicImageRecord = (image: {
  _id: Id<"verseImages">; storageId?: Id<"_storage">; imageUrl?: string; reference?: string; model: string;
  translationId?: string; aspectRatio?: string; imageMimeType?: string; imageWidth?: number; imageHeight?: number;
  createdAt: number; artStyleId?: string;
}) => {
  const imageUrl = getPublicImageUrl(image);
  return {
    id: image._id, imageUrl, reference: image.reference, model: image.model, artStyle: artStyleOf(image),
    translationId: image.translationId, aspectRatio: image.aspectRatio, imageMimeType: image.imageMimeType,
    imageWidth: image.imageWidth, imageHeight: image.imageHeight, createdAt: image.createdAt,
  };
};

/** Saved images of a prose work still in the owner's preview are shown only to an admin session (the guest token's session). */
async function visibleImageFilter(ctx: QueryCtx) {
  let isAdmin: boolean | undefined;
  return async (image: Doc<"verseImages">) => {
    if (!isOwnerOnlyWork(image.provenance?.workId)) return true;
    isAdmin ??= (await authenticatedGuest(ctx))?.tier === "admin";
    return isAdmin;
  };
}

/** Drop an unopened book's images unless the caller's guest session is an admin. */
async function onlyVisible(ctx: QueryCtx, images: Doc<"verseImages">[]) {
  const visible = await visibleImageFilter(ctx);
  const shown = await Promise.all(images.map(visible));
  return images.filter((_, index) => shown[index]);
}

export const getChapterImageStatus = internalQuery({
  args: { book: v.string(), chapter: v.number(),...styleFilterArgs },
  handler: async (ctx, args) => {
    // Query all verse images that match the book/chapter prefix
    // verseId format is like "genesis-1-1"
    const prefix = `${args.book.toLowerCase()}-${args.chapter}-`;
    // Use a prefix range so the index only scans this chapter's verseIds.
    const images = await onlyVisible(ctx, await withStyleFilter(ctx.db.query("verseImages").withIndex("by_verse", (q) =>
        q.gte("verseId", prefix).lt("verseId", `${prefix}~`)), normalizeStyleFilter(args)).collect());
    const imageCounts = new Map<number, number>();
    for (const image of images) {
      // Extract verse number from verseId (e.g., "genesis-1-15" -> 15)
      const verseStr = image.verseId.slice(prefix.length);
      const verseNum = parseInt(verseStr, 10);
      if (!isNaN(verseNum)) imageCounts.set(verseNum, (imageCounts.get(verseNum) ?? 0) + 1);
    }
    return Array.from(imageCounts.entries()).sort((a, b) => a[0] - b[0]).map(([verse, imageCount]) => ({ verse, imageCount }));
  },
});

/** Contents counts at most this many pictures per verse; a verse with more reports `morePictures`. */
export const CONTENTS_COUNT_CAP = 9;
const CONTENTS_MAX_VERSES = 200;

// The picture rule's database half (spec #434, "Which picture a spread shows"): the newest picture of a verse in the first of
// `styles` that has one, read from the verse-and-style index, so other pictures of the verse are never read. The caller orders
// `styles`: the chosen style, then any fallbacks, already narrowed by `readerStyles`.
export async function newestPictureInStyles(
  ctx: QueryCtx, verseId: string, styles: readonly string[], history?: readonly Doc<"verseImages">[],
): Promise<Doc<"verseImages"> | null> {
  for (const style of styles) {
    const stored: Array<string | undefined> = style === DEFAULT_ART_STYLE_ID ? [DEFAULT_ART_STYLE_ID, undefined] : [style];
    // A complete newest-first history has the same first row per stored style as the index.
    const found = history ? stored.map(value => history.find(image => image.artStyleId === value) ?? null)
      : await Promise.all(stored.map(value => ctx.db.query("verseImages")
        .withIndex("by_verse_artStyle", q => q.eq("verseId", verseId).eq("artStyleId", value)).order("desc").first()));
    const newest = found.reduce<Doc<"verseImages"> | null>((best, image) => (image && (!best || image.createdAt > best.createdAt) ? image : best), null);
    if (newest) return newest;
  }
  return null;
}

const PICTURE_RULE_MAX_STYLES = 12;

// The styles of `requested` (in its order) this caller may be shown pictures in: the public styles for everyone, and
// owner-only styles only for an admin session, whatever the client asks for.
export async function readerStyles(ctx: QueryCtx, requested: readonly string[]): Promise<string[]> {
  if (requested.length === 0 || requested.length > PICTURE_RULE_MAX_STYLES) throw new Error(`Give between 1 and ${PICTURE_RULE_MAX_STYLES} art styles`);
  for (const style of requested) normalizeStyleFilter({ artStyle: style });
  const unique = [...new Set(requested)];
  if (unique.every((style) => PUBLIC_GENERIC_STYLE_IDS.includes(style))) return unique;
  const isAdmin = (await authenticatedGuest(ctx))?.tier === "admin";
  return isAdmin ? unique : unique.filter((style) => PUBLIC_GENERIC_STYLE_IDS.includes(style));
}

async function pictureSummary(ctx: QueryCtx, image: Doc<"verseImages">) {
  const imageUrl = (image.storageId ? await ctx.storage.getUrl(image.storageId) : null) ?? image.imageUrl ?? null;
  return imageUrl ? { id: image._id, imageUrl, thumbnailUrl: await thumbnailUrlOf(ctx, image), artStyle: artStyleOf(image) } : null;
}

/** The picture a verse's spread shows under `styles` (already narrowed by `readerStyles`), or null when it is unpainted. */
async function spreadPictureOf(ctx: QueryCtx, verseId: string, styles: readonly string[], visible: (image: Doc<"verseImages">) => Promise<boolean>) {
  const newest = await newestPictureInStyles(ctx, verseId, styles);
  if (!newest || !(await visible(newest))) return null;
  return pictureSummary(ctx, newest);
}

// The spread's picture (#440): the newest picture of the verse in the first of `styles` (the chosen style, then the other
// styles the reader may see, in the style set's order) that has one, or null when the verse is unpainted.
export const getSpreadPicture = query({
  args: { verseId: v.string(), styles: v.array(v.string()) },
  handler: async (ctx, args) => spreadPictureOf(ctx, args.verseId, await readerStyles(ctx, args.styles), await visibleImageFilter(ctx)),
});

export const STYLE_EXAMPLE_VERSE_ID = "genesis-1-1";

// Look's art style examples (#440): for each style the reader may see, in order, the verse's own newest picture in it, else
// the example verse's, else null.
export const getStyleExamples = query({
  args: { verseId: v.string(), styles: v.array(v.string()) },
  handler: async (ctx, args) => {
    const styles = await readerStyles(ctx, args.styles);
    const visible = await visibleImageFilter(ctx);
    return Promise.all(styles.map(async (style) => ({
      style,
      picture: (await spreadPictureOf(ctx, args.verseId, [style], visible))
        ?? (args.verseId === STYLE_EXAMPLE_VERSE_ID ? null : await spreadPictureOf(ctx, STYLE_EXAMPLE_VERSE_ID, [style], visible)),
    })));
  },
});

// Contents (#445): per verse, the tile picture (by the picture rule, as the spread shows it) with its thumbnail, how many
// pictures the verse has in any style, counted up to CONTENTS_COUNT_CAP, and whether that picture has a finished video (#447,
// #479).
export async function readChapterContents(ctx: QueryCtx, args: { verseIds: string[]; styles: string[] }) {
  if (args.verseIds.length > CONTENTS_MAX_VERSES) throw new Error(`verseIds cannot exceed ${CONTENTS_MAX_VERSES} items`);
  const styles = await readerStyles(ctx, args.styles);
  const visible = await visibleImageFilter(ctx);
  return Promise.all(args.verseIds.map(async (verseId) => {
    const window = await ctx.db.query("verseImages").withIndex("by_verse", q => q.eq("verseId", verseId))
      .order("desc").take(CONTENTS_COUNT_CAP + 1);
    if (!window.length || !(await visible(window[0]))) {
      return { verseId, picture: null, pictureCount: 0, morePictures: false, hasVideo: false };
    }
    const morePictures = window.length > CONTENTS_COUNT_CAP;
    const newest = await newestPictureInStyles(ctx, verseId, styles, morePictures ? undefined : window);
    // The play mark follows the tile's own picture (#479): one finished video of that picture says it has one. Its
    // style is one the reader may see, since the picture rule chose it from `readerStyles`.
    const video = newest
      ? await ctx.db.query("videoJobs").withIndex("by_source_status", (q) => q.eq("sourceImageId", newest._id).eq("status", "completed")).first()
      : null;
    return {
      verseId, picture: newest ? await pictureSummary(ctx, newest) : null,
      pictureCount: Math.min(window.length, CONTENTS_COUNT_CAP), morePictures,
      hasVideo: video !== null,
    };
  }));
}

export const getChapterContents = query({
  args: { verseIds: v.array(v.string()), styles: v.array(v.string()) },
  handler: (ctx, args) => readChapterContents(ctx, args),
});

const ALL_BOOK_SLUGS = Object.keys(BOOK_BY_SLUG);

async function findBooksWithImages(ctx: QueryCtx, filter: StyleFilter | null = null): Promise<string[]> {
  const checks = await Promise.all(
    ALL_BOOK_SLUGS.map(async (slug) => {
      const exists = await existsInVerseRange(ctx, `${slug}-`, filter);
      return exists ? slug : null;
    }));
  return checks.filter((slug): slug is string => slug !== null);
}

// Get all book slugs that have at least one image. Performance: Uses parallel prefix scans on the by_verse index instead of a
// full table scan.
export const getBooksWithImages = internalQuery({
  args: { ...styleFilterArgs },
  handler: async (ctx, args) => {
    return findBooksWithImages(ctx, normalizeStyleFilter(args));
  },
});

export const getChaptersWithImages = internalQuery({
  args: { book: v.string(),...styleFilterArgs },
  handler: async (ctx, args) => {
    const prefix = `${args.book.toLowerCase()}-`;
    const images = await onlyVisible(ctx, await withStyleFilter(ctx.db.query("verseImages").withIndex("by_verse", (q) =>
        q.gte("verseId", prefix).lt("verseId", `${prefix}~`)), normalizeStyleFilter(args)).collect());
    const chaptersWithImages = new Set<number>();
    for (const image of images) {
      // Extract chapter from verseId: "genesis-1-15" -> 1
      // The suffix after prefix is "chapter-verse"
      const suffix = image.verseId.slice(prefix.length);
      const match = suffix.match(/^(\d+)-\d+$/);
      if (match) chaptersWithImages.add(parseInt(match[1], 10));
    }
    return Array.from(chaptersWithImages).sort((a, b) => a - b);
  },
});

/** Whether `verseId` is a verse of `book` that Contents shows a tile for (its chapter and verse within the book). */
function isContentsVerse(book: BibleBook, verseId: string) {
  const match = verseId.startsWith(`${book.slug}-`) ? verseId.slice(book.slug.length).match(/^-(\d+)-(\d+)$/) : null;
  if (!match) return false;
  const [chapter, verse] = [Number(match[1]), Number(match[2])];
  // Only the id Contents itself asks for ("romans-14-1", not "romans-014-001").
  return verseId === `${book.slug}-${chapter}-${verse}` && verse >= 1 && verse <= (book.chapters[chapter - 1] ?? 0);
}

// Whether any verse of `book` in [prefix, prefix~) shows a picture on its Contents tile under `styles` (already narrowed by
// `readerStyles`): the same picture rule the wall uses, so a verse beyond the book's last verse, a hidden picture or one whose
// file is gone does not count.
async function hasPictureInRange(ctx: QueryCtx, book: BibleBook, prefix: string, styles: readonly string[], visible: (image: Doc<"verseImages">) => Promise<boolean>) {
  const seenVerses = new Set<string>();
  for (const style of styles) {
    const stored: Array<string | undefined> = style === DEFAULT_ART_STYLE_ID ? [DEFAULT_ART_STYLE_ID, undefined] : [style];
    for (const value of stored) {
      for await (const image of ctx.db.query("verseImages")
        .withIndex("by_artStyle_verse", (q) => q.eq("artStyleId", value).gte("verseId", prefix).lt("verseId", `${prefix}~`))) {
        if (seenVerses.has(image.verseId)) continue;
        seenVerses.add(image.verseId);
        if (isContentsVerse(book, image.verseId) && (await spreadPictureOf(ctx, image.verseId, styles, visible))) return true;
      }
    }
  }
  return false;
}

// The Bible books with at least one picture in the reader's styles (the picture rule's styles, as Contents passes them), for
// the dots on Contents' book list.
export const getPaintedBooks = query({
  args: { styles: v.array(v.string()) },
  handler: async (ctx, args) => {
    const styles = await readerStyles(ctx, args.styles);
    const visible = await visibleImageFilter(ctx);
    const painted = await Promise.all(ALL_BOOK_SLUGS.map((slug) => hasPictureInRange(ctx, BOOK_BY_SLUG[slug], `${slug}-`, styles, visible)));
    return ALL_BOOK_SLUGS.filter((_, index) => painted[index]);
  },
});

// The chapters of a Bible book with at least one picture in the reader's styles, so Contents' chapter row can mark them: a
// chapter is marked exactly when its wall would show a picture.
export const getPaintedChapters = query({
  args: { book: v.string(), styles: v.array(v.string()) },
  handler: async (ctx, args) => {
    const book = Object.prototype.hasOwnProperty.call(BOOK_BY_SLUG, args.book) ? BOOK_BY_SLUG[args.book] : undefined;
    if (!book) throw new Error("Unknown book");
    const styles = await readerStyles(ctx, args.styles);
    const visible = await visibleImageFilter(ctx);
    const chapters = book.chapters.map((_, index) => index + 1);
    const painted = await Promise.all(chapters.map((chapter) => hasPictureInRange(ctx, book, `${args.book}-${chapter}-`, styles, visible)));
    return chapters.filter((_, index) => painted[index]);
  },
});

export const getPublicApiIndex = query({
  args: { serverSecret: v.string() },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const books = await findBooksWithImages(ctx);
    return { books, booksWithImagesCount: books.length };
  },
});

export const getPublicBooksWithImages = query({
  args: { serverSecret: v.string(), artStyle: v.optional(v.string()) },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    return findBooksWithImages(ctx, normalizeStyleFilter(args));
  },
});

export const getPublicChaptersWithImages = query({
  args: { book: v.string(), chapterCount: v.number(), serverSecret: v.string(), artStyle: v.optional(v.string()) },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const filter = normalizeStyleFilter(args);
    const MAX_CHAPTERS = 150;
    if (
      !Number.isInteger(args.chapterCount) || args.chapterCount < 1 || args.chapterCount > MAX_CHAPTERS) {
      throw new Error(`chapterCount must be an integer between 1 and ${MAX_CHAPTERS}`);
    }
    const checks = await Promise.all(
      Array.from({ length: args.chapterCount }, async (_, index) => {
        const chapter = index + 1;
        const exists = await existsInVerseRange(ctx, `${args.book.toLowerCase()}-${chapter}-`, filter);
        return exists ? chapter : null;
      }));
    return checks.filter((chapter): chapter is number => chapter !== null);
  },
});

export const getPublicVerseLatestImage = query({
  args: { verseId: v.string(), serverSecret: v.string(), artStyle: v.optional(v.string()) },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const image = await withStyleFilter(ctx.db.query("verseImages").withIndex("by_verse", (q) => q.eq("verseId", args.verseId))
      .order("desc"), normalizeStyleFilter(args)).first();
    if (!image) return null;
    return toPublicImageRecord(image);
  },
});

export const listPublicVerseImagesPaginated = query({
  args: { verseId: v.string(), paginationOpts: paginationOptsValidator, serverSecret: v.string(), artStyle: v.optional(v.string()) },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const page = await withStyleFilter(ctx.db.query("verseImages").withIndex("by_verse", (q) => q.eq("verseId", args.verseId))
      .order("desc"), normalizeStyleFilter(args)).paginate(args.paginationOpts);
    const images = page.page.map((image) => toPublicImageRecord(image));
    return { page: images, continueCursor: page.continueCursor, isDone: page.isDone };
  },
});

export const getPublicChapterLatestImages = query({
  args: { verseIds: v.array(v.string()), serverSecret: v.string(), artStyle: v.optional(v.string()) },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const filter = normalizeStyleFilter(args);
    const MAX_VERSES = 200;
    if (args.verseIds.length > MAX_VERSES) throw new Error(`verseIds array cannot exceed ${MAX_VERSES} items`);
    const results = await Promise.all(
      args.verseIds.map(async (verseId) => {
        const image = await withStyleFilter(ctx.db.query("verseImages").withIndex("by_verse", (q) => q.eq("verseId", verseId))
          .order("desc"), filter).first();
        if (!image) return null;
        return { verseId, image: toPublicImageRecord(image) };
      }));
    return results.filter((result): result is NonNullable<typeof result> => result !== null);
  },
});

export const getImageHistory = query({
  args: {
    verseId: v.string(), limit: v.optional(v.number()),
    refreshToken: v.optional(v.number()), ...styleFilterArgs,
  },
  handler: async (ctx, args) => {
    const query = withStyleFilter(ctx.db.query("verseImages").withIndex("by_verse", (q) => q.eq("verseId", args.verseId))
      .order("desc"), normalizeStyleFilter(args));
    const found = args.limit ? await query.take(args.limit) : await query.collect();
    const visible = await visibleImageFilter(ctx);
    const shown = await Promise.all(found.map(visible));
    const images = found.filter((_, index) => shown[index]);
    // Resolve storage URLs (fallback to stored imageUrl if storage object is unavailable)
    const results = await Promise.all(
      images.map(async (image) => {
        let imageUrl = image.imageUrl;
        if (image.storageId) imageUrl = (await ctx.storage.getUrl(image.storageId)) ?? imageUrl;
        return {
          id: image._id, imageUrl, thumbnailUrl: await thumbnailUrlOf(ctx, image), model: image.model, prompt: image.prompt,
          reference: image.reference, verseText: image.verseText, generationNumber: image.generationNumber,
          promptVersion: image.promptVersion, translationId: image.translationId, provider: image.provider,
          providerRequestId: image.providerRequestId, creditsCost: image.creditsCost, costUsd: image.costUsd,
          durationMs: image.durationMs, aspectRatio: image.aspectRatio, sourceImageUrl: image.sourceImageUrl,
          imageMimeType: image.imageMimeType, imageSizeBytes: image.imageSizeBytes, imageWidth: image.imageWidth,
          imageHeight: image.imageHeight, createdAt: image.createdAt, ...imageSourceFields(image),
        };
      }));
    return results.filter((r) => r.imageUrl);
  },
});

// The glow behind an unpainted verse (#439): the spread picture (by the picture rule, under `styles`) of the nearest earlier
// verse of the same chapter that has one, or null. A few indexed reads per earlier verse, stopping at the first hit, so it
// never reads the whole chapter. Verse ids are compared exactly ("john-1-1"), never as a prefix, so "john-1-10" and
// "john-11-1" never count for John 1:1.
const EARLIER_MOMENTS_CAP = 200;
export const getNearestEarlierPicture = query({
  args: {
    verseId: v.string(), styles: v.array(v.string()),
    // A prose moment's earlier moments in its division, nearest first: their ids say nothing of their order. Without
    // it, the Bible verse's earlier verses in its chapter.
    earlier: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const styles = await readerStyles(ctx, args.styles);
    let candidates: string[];
    if (args.earlier) {
      if (args.earlier.length > EARLIER_MOMENTS_CAP) throw new Error(`At most ${EARLIER_MOMENTS_CAP} earlier moments can be looked through`);
      candidates = args.earlier;
    } else {
      const match = /^(.+-\d+)-(\d+)$/.exec(args.verseId);
      if (!match) return null;
      // No chapter has more verses than the cap (Psalm 119 has 176), so a larger number looks back only that far.
      const verse = Number(match[2]);
      candidates = Array.from({ length: Math.min(verse - 1, EARLIER_MOMENTS_CAP) }, (_, index) => `${match[1]}-${verse - 1 - index}`);
    }
    const visible = await visibleImageFilter(ctx);
    for (const verseId of candidates) {
      const picture = await spreadPictureOf(ctx, verseId, styles, visible);
      if (picture) return { verseId, id: picture.id, imageUrl: picture.imageUrl, thumbnailUrl: picture.thumbnailUrl };
    }
    return null;
  },
});

/** The base of public image links, for owner tools whose Convex URL is a custom domain that serves no HTTP actions. */
export const getPublicImageBase = query({
  args: { serverSecret: v.string() },
  handler: async (_ctx, args) => {
    validateServerSecret(args.serverSecret);
    return getPublicStorageImageBaseUrl();
  },
});

export const getImageProvenance = query({
  args: { serverSecret: v.string(), imageId: v.string() },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const id = ctx.db.normalizeId("verseImages", args.imageId);
    const image = id ? await ctx.db.get(id) : null;
    if (!image) return null;
    const imageUrl = image.storageId ? (await ctx.storage.getUrl(image.storageId)) ?? image.imageUrl ?? null : image.imageUrl ?? null;
    return {
      id: image._id, verseId: image.verseId, reference: image.reference, verseText: image.verseText, translationId: image.translationId, model: image.model, promptVersion: image.promptVersion,
      createdAt: image.createdAt, imageUrl, ...imageSourceFields(image), provenance: image.provenance ?? null,
    };
  },
});

function generationRequest(ctx: QueryCtx, requestId: string) {
  return ctx.db.query("imageGenerationRequests").withIndex("by_requestId", q => q.eq("requestId", requestId)).first();
}

export const getGenerationRequestStatus = query({
  args: { requestId: v.string() },
  handler: async (ctx, args) => {
    const guest = await authenticatedGuest(ctx);
    if (!guest) return null;
    const request = await generationRequest(ctx, args.requestId);
    if (!request || request.sid !== guest.sid) return null;
    return {
      requestId: request.requestId, status: request.status, error: request.error, createdAt: request.createdAt,
      updatedAt: request.updatedAt, startedAt: request.startedAt, completedAt: request.completedAt, durationMs: request.durationMs,
    };
  },
});

type GenerationIntent = Pick<Doc<"imageGenerationRequests">,
  "requestId" | "status" | "generationId" | "engine" | "artStyleId" | "engineCommitments" | "error"
> & {
  alreadyExists: boolean;
  conflict?: boolean;
  savedImage?: Pick<Doc<"verseImages">, "model" | "creditsCost" | "durationMs" | "reference" | "translationId" | "verseText" | "promptInputs"> & {
    id: Id<"verseImages">; imageUrl: string | null; thumbnailUrl: string | null;
  };
};

async function existingIntentResult(
  ctx: QueryCtx, existing: Doc<"imageGenerationRequests">,
  args: { requestId: string; sid: string; inputFingerprint: string }) {
  if (existing.sid !== args.sid || existing.inputFingerprint !== args.inputFingerprint) {
    return { requestId: args.requestId, status: "failed" as const, alreadyExists: true, conflict: true };
  }
  const generationId = existing.generationId;
  const image = generationId ? await ctx.db.query("verseImages")
    .withIndex("by_generationId", (q) => q.eq("generationId", generationId)).first() : null;
  return {
    requestId: existing.requestId, status: existing.status, alreadyExists: true,
    generationId: existing.generationId, error: existing.error,
    // The engine the request was accepted with: a replay never switches engines or reprices.
    engine: existing.engine ?? ("legacy" as const), artStyleId: existing.artStyleId, engineCommitments: existing.engineCommitments,
    ...(image ? { savedImage: {
      id: image._id, imageUrl: image.storageId ? await ctx.storage.getUrl(image.storageId) : image.imageUrl ?? null,
      thumbnailUrl: await thumbnailUrlOf(ctx, image), model: image.model, creditsCost: image.creditsCost, durationMs: image.durationMs,
      reference: image.reference, translationId: image.translationId, verseText: image.verseText, promptInputs: image.promptInputs,
    } } : {}),
  };
}

/** Authenticated HTTP retry lookup; performed before external catalog/Scripture reads. */
export const getGenerationIntent = query({
  args: { requestId: v.string(), sid: v.string(), inputFingerprint: v.string(), serverSecret: v.string() },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const existing = await generationRequest(ctx, args.requestId);
    return existing ? existingIntentResult(ctx, existing, args) : null;
  },
});

export const createGenerationRequest = mutation({
  args: {
    requestId: v.string(), inputFingerprint: v.string(), generationId: v.string(), executorVersion: v.literal("next-image-v1"),
    // "accepted-maximum-v1" (#60): the hold is the accepted maximum and the charge never passes it. Requests admitted
    // earlier keep "legacy-image-v1".
    billingPolicyVersion: v.union(v.literal("legacy-image-v1"), v.literal("accepted-maximum-v1")),
    ...generationFields, renderingPacket: generationProgress.renderingPacket, serverSecret: v.string(),
  },
  handler: async (ctx, { serverSecret, ...args }): Promise<GenerationIntent> => {
    validateServerSecret(serverSecret);
    const existing = await generationRequest(ctx, args.requestId);
    if (existing) return existingIntentResult(ctx, existing, args);
    if (args.engine === "generic" && !args.engineCommitments) {
      throw new Error("A generic-engine request must carry its commitments before it is accepted");
    }
    const now = Date.now();
    const engine = args.engine ?? "legacy";
    // New renders arrive prepared. Older callers can still enqueue before supplying a packet.
    const status = args.renderingPacket ? "generating" : "queued";
    await ctx.db.insert("imageGenerationRequests", {
      ...args, engine, status, createdAt: now, updatedAt: now, ...(args.renderingPacket && { startedAt: now }),
    });
    return { requestId: args.requestId, generationId: args.generationId, status, alreadyExists: false, engine, artStyleId: args.artStyleId, engineCommitments: args.engineCommitments };
  },
});

// Withdraw a request whose hold was refused (insufficient credits or the daily limit), so its id stays usable after a top-up,
// a reset or another verse's hold settling (#530): a refusal before any work leaves no request, as one refused before
// admission never had.
export const withdrawRefusedRequest = mutation({
  args: { requestId: v.string(), generationId: v.string(), serverSecret: v.string() },
  handler: async (ctx, args): Promise<{ withdrawn: boolean }> => {
    validateServerSecret(args.serverSecret);
    const request = await generationRequest(ctx, args.requestId);
    if (!request || request.generationId !== args.generationId) return { withdrawn: false };
    if ((request.status !== "queued" && request.status !== "generating") || request.providerRequestId || request.actualCreditsCost !== undefined) {
      return { withdrawn: false };
    }
    await ctx.db.delete(request._id);
    return { withdrawn: true };
  },
});

export const updateGenerationRequest = mutation({
  args: { requestId: v.string(), ...generationProgress, serverSecret: v.string() },
  handler: async (ctx, { requestId, serverSecret, ...args }): Promise<{ success: boolean; error?: string }> => {
    validateServerSecret(serverSecret);
    const request = await generationRequest(ctx, requestId);
    if (!request) return { success: false, error: "Request not found" };
    if (request.status === "succeeded" || request.status === "failed") {
      return { success: request.status === args.status, ...(request.status !== args.status ? { error: "Request is terminal" } : {}) };
    }
    if (args.generationId && request.generationId && args.generationId !== request.generationId) {
      return { success: false, error: "Billing identity is immutable" };
    }
    const transitions = {
      queued: ["queued", "planning", "generating", "failed"], planning: ["planning", "generating", "failed"],
      generating: ["generating", "succeeded", "failed"],
    };
    if (!transitions[request.status].includes(args.status)) return { success: false, error: "Invalid request transition" };
    const now = Date.now();
    const patch: Partial<Doc<"imageGenerationRequests">> = { ...args, updatedAt: now };
    if (args.status === "planning" || args.status === "generating") patch.startedAt = request.startedAt ?? now;
    if (args.status === "succeeded" || args.status === "failed") {
      patch.completedAt = now;
      if (patch.durationMs === undefined && request.startedAt) patch.durationMs = now - request.startedAt;
    }
    await ctx.db.patch(request._id, patch);
    return { success: true };
  },
});

export const getSettlementState = query({
  args: { generationId: v.string(), sid: v.string(), serverSecret: v.string() },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const entries = await ctx.db.query("creditLedger")
      .withIndex("by_generationId", (q) => q.eq("generationId", args.generationId).eq("sid", args.sid)).collect();
    return summarizeGenerationSettlement(entries).state;
  },
});

export const discardImageByGenerationId = action({
  args: { generationId: v.string(), serverSecret: v.string() },
  handler: async (ctx, args): Promise<{ deleted: boolean }> => {
    validateServerSecret(args.serverSecret);
    const image = await ctx.runQuery(internal.verseImages.getImageByGenerationId, { generationId: args.generationId });
    if (!image) return { deleted: false };
    // Row first: a failed blob delete then leaves only an orphan, never a row pointing at a missing file.
    await ctx.runMutation(internal.verseImages.deleteImageRow, { id: image._id });
    for (const storageId of [image.storageId, image.thumbnailStorageId]) {
      if (storageId) await ctx.storage.delete(storageId).catch(() => {});
    }
    return { deleted: true };
  },
});

export const deleteImageRow = internalMutation({
  args: { id: v.id("verseImages") },
  handler: async (ctx, args) => {
    const image = await ctx.db.get(args.id);
    if (image) await ctx.db.delete(args.id);
  },
});

export const getImageByGenerationId = internalQuery({
  args: { generationId: v.string() },
  handler: async (ctx, args) => {
    return ctx.db.query("verseImages").withIndex("by_generationId", (q) => q.eq("generationId", args.generationId)).first();
  },
});

/** Delete a thumbnail blob that lost a race, unless it is the kept one or another picture uses it. */
async function deleteUnreferencedThumbnail(ctx: MutationCtx, candidate: Id<"_storage"> | undefined, kept: Id<"_storage"> | undefined) {
  if (!candidate || candidate === kept) return;
  const referenced = await ctx.db.query("verseImages")
    .withIndex("by_thumbnailStorageId", (q) => q.eq("thumbnailStorageId", candidate)).first();
  if (!referenced) await ctx.storage.delete(candidate);
}

export const saveImageWithStorage = internalMutation({
  args: {
    ...imageFields, ...imageFileFields,
    storageId: v.id("_storage"), thumbnailStorageId: v.optional(v.id("_storage")), requestId: v.optional(v.string()),
  },
  handler: async (ctx, { requestId, ...args }) => {
    // A save can finish after the engine gave up. The request is marked failed before the discard runs,
    // so checking it here closes the race: a later save must not recreate a picture nobody paid for.
    if (requestId && args.generationId) {
      const request = await generationRequest(ctx, requestId);
      if (request?.generationId === args.generationId && request.status === "failed") {
        // The action deletes the blobs outside this transaction, where the throw cannot roll the deletes back.
        throw new Error("Generation failed before the image was saved");
      }
    }
    if (args.generationId) {
      const existing = await ctx.db.query("verseImages")
        .withIndex("by_generationId", (q) => q.eq("generationId", args.generationId)).first();
      if (existing) {
        // A losing concurrent upload is disposable only when no image references it.
        if (existing.storageId !== args.storageId) {
          const referenced = await ctx.db.query("verseImages")
            .withIndex("by_storageId", (q) => q.eq("storageId", args.storageId)).first();
          if (!referenced) await ctx.storage.delete(args.storageId);
        }
        await deleteUnreferencedThumbnail(ctx, args.thumbnailStorageId, existing.thumbnailStorageId);
        return existing._id;
      }
    }
    if (!await ctx.db.system.get(args.storageId)) throw new Error("Image blob not found");
    // A missing thumbnail blob only costs the picture its small copy.
    const thumbnailStorageId = args.thumbnailStorageId && await ctx.db.system.get(args.thumbnailStorageId) ? args.thumbnailStorageId : undefined;
    return ctx.db.insert("verseImages", { ...args, thumbnailStorageId, createdAt: Date.now() });
  },
});

export const getImageById = internalQuery({
  args: { imageId: v.id("verseImages") }, handler: async (ctx, args) => await ctx.db.get(args.imageId),
});

// Public mutation to record that an image was displayed to a visitor. This intentionally keeps the server-side signal
// lightweight: the UI only records one impression per displayed persisted image during a page lifetime, and the mutation
// trusts that client-side dedupe rather than maintaining per-visitor server state. The count is used as a soft ranking hint
// for scheduled Nostr publishing, not as a security-sensitive metric.
export const recordImageImpression = mutation({
  args: { imageId: v.id("verseImages") },
  handler: async (ctx, args) => {
    const image = await ctx.db.get(args.imageId);
    if (!image) return { success: false };
    // At most `MAX_IMPRESSIONS_PER_MINUTE` writes per image each minute: a burst cannot spin the
    // document or the write budget, and the count remains a soft ranking hint.
    const now = Date.now();
    const minute = Math.floor(now / 60_000);
    const sameMinute = image.impressionWindowStart === minute;
    const inWindow = sameMinute ? image.impressionWindowCount ?? 0 : 0;
    if (inWindow >= MAX_IMPRESSIONS_PER_MINUTE) return { success: true, counted: false };
    await ctx.db.patch(args.imageId, {
      impressionCount: (image.impressionCount ?? 0) + 1, lastImpressionAt: now, impressionWindowStart: minute,
      impressionWindowCount: inWindow + 1,
    });
    return { success: true, counted: true };
  },
});

export const recordNostrPublication = internalMutation({
  args: { imageId: v.id("verseImages"), eventId: v.string(), relays: v.array(v.string()), publishedAt: v.number() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.imageId, { nostrEventId: args.eventId, nostrPublishedAt: args.publishedAt, nostrRelays: args.relays });
  },
});

const decodeBase64ToBytes = (base64: string) => {
  const cleaned = base64.replace(/[\r\n\s]/g, "");
  // Standard base64, padding only at the end (or omitted): anything else would decode to bytes
  // the sender never sent.
  const padded = cleaned.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(cleaned);
  const unpadded = (cleaned.length % 4 === 2 || cleaned.length % 4 === 3) && /^[A-Za-z0-9+/]+$/.test(cleaned);
  if (cleaned.length === 0 || !(padded || unpadded)) throw new ImageValidationError("Invalid base64 image data");
  // Convex already ships a portable decoder for its JSON bytes representation.
  const bytes = jsonToConvex({ $bytes: cleaned.padEnd(Math.ceil(cleaned.length / 4) * 4, "=") });
  if (!(bytes instanceof ArrayBuffer)) throw new ImageValidationError("Invalid base64 image data");
  return new Uint8Array(bytes);
};

const normalizeMimeType = (value?: string | null) => {
  if (!value) return undefined;
  const trimmed = value.split(";")[0]?.trim();
  return trimmed || undefined;
};

const deriveProvider = (model: string) => {
  const provider = model.split("/")[0];
  if (!provider) return undefined;
  return provider.charAt(0).toUpperCase() + provider.slice(1);
};

type ImageDimensions = { width: number; height: number };
const readUint16BE = (bytes: Uint8Array, offset: number) => {
  if (offset + 1 >= bytes.length) return null;
  return (bytes[offset] << 8) | bytes[offset + 1];
};

const readUint16LE = (bytes: Uint8Array, offset: number) => {
  if (offset + 1 >= bytes.length) return null;
  return bytes[offset] | (bytes[offset + 1] << 8);
};

const readUint24LE = (bytes: Uint8Array, offset: number) => {
  if (offset + 2 >= bytes.length) return null;
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
};

const readUint32BE = (bytes: Uint8Array, offset: number) => {
  if (offset + 3 >= bytes.length) return null;
  return (((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0);
};

const matchesAscii = (bytes: Uint8Array, offset: number, value: string) => {
  if (offset + value.length > bytes.length) return false;
  for (let i = 0; i < value.length; i += 1) {
    if (bytes[offset + i] !== value.charCodeAt(i)) return false;
  }
  return true;
};

const parsePngDimensions = (bytes: Uint8Array): ImageDimensions | null => {
  if (bytes.length < 24) return null;
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[i] !== signature[i]) return null;
  }
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  if (!width || !height) return null;
  return { width, height };
};

const parseGifDimensions = (bytes: Uint8Array): ImageDimensions | null => {
  if (bytes.length < 10) return null;
  if (!matchesAscii(bytes, 0, "GIF")) return null;
  const width = readUint16LE(bytes, 6);
  const height = readUint16LE(bytes, 8);
  if (!width || !height) return null;
  return { width, height };
};

const parseJpegDimensions = (bytes: Uint8Array): ImageDimensions | null => {
  if (bytes.length < 4) return null;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (bytes[offset] === 0xff) {
      offset += 1;
    }
    const marker = bytes[offset];
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) break;
    const length = readUint16BE(bytes, offset);
    if (!length || length < 2) return null;
    const isSOF =
      marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3 || marker === 0xc5 || marker === 0xc6 ||
      marker === 0xc7 ||
      marker === 0xc9 ||
      marker === 0xca ||
      marker === 0xcb ||
      marker === 0xcd ||
      marker === 0xce ||
      marker === 0xcf;
    if (isSOF) {
      const height = readUint16BE(bytes, offset + 3);
      const width = readUint16BE(bytes, offset + 5);
      if (!width || !height) return null;
      return { width, height };
    }
    offset += length;
  }
  return null;
};

const parseWebpDimensions = (bytes: Uint8Array): ImageDimensions | null => {
  if (bytes.length < 30) return null;
  if (!matchesAscii(bytes, 0, "RIFF") || !matchesAscii(bytes, 8, "WEBP")) return null;
  const chunkType = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  const chunkDataStart = 20;
  if (chunkType === "VP8X") {
    const widthMinusOne = readUint24LE(bytes, chunkDataStart + 4);
    const heightMinusOne = readUint24LE(bytes, chunkDataStart + 7);
    if (widthMinusOne === null || heightMinusOne === null) return null;
    return { width: widthMinusOne + 1, height: heightMinusOne + 1 };
  }
  if (chunkType === "VP8 ") {
    const widthRaw = readUint16LE(bytes, chunkDataStart + 6);
    const heightRaw = readUint16LE(bytes, chunkDataStart + 8);
    if (!widthRaw || !heightRaw) return null;
    return { width: widthRaw & 0x3fff, height: heightRaw & 0x3fff };
  }
  if (chunkType === "VP8L") {
    if (bytes[chunkDataStart] !== 0x2f) return null;
    const b0 = bytes[chunkDataStart + 1];
    const b1 = bytes[chunkDataStart + 2];
    const b2 = bytes[chunkDataStart + 3];
    const b3 = bytes[chunkDataStart + 4];
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return { width, height };
  }
  return null;
};

const readUint32LEAt = (bytes: Uint8Array, offset: number) =>
  offset + 4 <= bytes.length ? (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0 : null;

const isCompletePng = (bytes: Uint8Array) => {
  let offset = 8;
  let first = true;
  let dataBytes = 0;
  while (offset + 12 <= bytes.length) {
    const length = readUint32BE(bytes, offset);
    if (length === null) return false;
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    const end = offset + 12 + length;
    if (end > bytes.length) return false;
    if (first && (type !== "IHDR" || length !== 13)) return false;
    first = false;
    if (type === "IDAT") dataBytes += length;
    if (type === "IEND") return dataBytes > 0;
    offset = end;
  }
  return false;
};

// JPEG: every marker segment fits, at least one scan, and the walk reaches an end-of-image marker. Entropy-coded data after
// each scan header runs to the next marker that is neither a stuffed 0xFF00 nor a restart; later segments (tables, comments,
// further scans) are skipped by their declared lengths, so bytes inside them are never mistaken for the end.
const isCompleteJpeg = (bytes: Uint8Array) => {
  let offset = 2;
  let sawScan = false;
  let entropyBytes = 0;
  while (offset + 2 <= bytes.length) {
    if (bytes[offset] !== 0xff) return false;
    const marker = bytes[offset + 1];
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === 0xd9) return sawScan && entropyBytes > 0;
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { offset += 2; continue; }
    const length = readUint16BE(bytes, offset + 2);
    if (length === null || length < 2 || offset + 2 + length > bytes.length) return false;
    offset += 2 + length;
    if (marker !== 0xda) continue;
    sawScan = true;
    while (offset < bytes.length) {
      if (bytes[offset] !== 0xff) { offset += 1; entropyBytes += 1; continue; }
      if (offset + 1 >= bytes.length) return false;
      const next = bytes[offset + 1];
      if (next === 0x00) { offset += 2; entropyBytes += 1; continue; }
      if (next >= 0xd0 && next <= 0xd7) { offset += 2; continue; }
      if (next === 0xff) { offset += 1; continue; }
      break;
    }
  }
  return false;
};

const isCompleteGif = (bytes: Uint8Array) => {
  if (!matchesAscii(bytes, 0, "GIF87a") && !matchesAscii(bytes, 0, "GIF89a")) return false;
  if (bytes.length < 14) return false;
  let offset = 13;
  if (bytes[10] & 0x80) offset += 3 * 2 ** ((bytes[10] & 0x07) + 1);
  const skipSubBlocks = (at: number) => {
    let position = at;
    while (position < bytes.length) {
      const size = bytes[position];
      position += 1;
      if (size === 0) return position;
      position += size;
    }
    return -1;
  };
  let sawImage = false;
  while (offset < bytes.length) {
    const introducer = bytes[offset];
    if (introducer === 0x3b) return sawImage;
    if (introducer === 0x21) {
      offset = skipSubBlocks(offset + 2);
    } else if (introducer === 0x2c) {
      if (offset + 10 > bytes.length) return false;
      const packed = bytes[offset + 9];
      offset += 10;
      if (packed & 0x80) offset += 3 * 2 ** ((packed & 0x07) + 1);
      offset = skipSubBlocks(offset + 1);
      sawImage = true;
    } else {
      return false;
    }
    if (offset < 0) return false;
  }
  return false;
};

/** Whether a VP8 or VP8L chunk carries an encoded image header, not just its name. */
const isWebpImageChunk = (bytes: Uint8Array, type: string, start: number, size: number) => {
  if (type === "VP8 ") return size >= 10 && bytes[start + 3] === 0x9d && bytes[start + 4] === 0x01 && bytes[start + 5] === 0x2a;
  if (type === "VP8L") return size >= 5 && bytes[start] === 0x2f;
  return false;
};

/** Walks padded RIFF chunks from `from` to exactly `to`; null when one overruns, else whether an encoded image was found. */
const walkWebpChunks = (bytes: Uint8Array, from: number, to: number, insideFrame = false): boolean | null => {
  let offset = from;
  let sawImage = false;
  while (offset + 8 <= to) {
    const type = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    const size = readUint32LEAt(bytes, offset + 4);
    if (size === null) return null;
    const start = offset + 8;
    const next = start + size + (size % 2);
    if (next > to) return null;
    if (isWebpImageChunk(bytes, type, start, size)) sawImage = true;
    // An animation frame holds its image in nested chunks after a 16-byte frame header.
    if (type === "ANMF") {
      if (insideFrame || size < 16) return null;
      const nested = walkWebpChunks(bytes, start + 16, start + size, true);
      if (nested === null) return null;
      if (nested) sawImage = true;
    }
    offset = next;
  }
  return offset === to ? sawImage : null;
};

/** WebP: the RIFF size fits the data, its padded chunks fill it exactly, and one holds an encoded image. */
const isCompleteWebp = (bytes: Uint8Array) => {
  const riffSize = readUint32LEAt(bytes, 4);
  if (riffSize === null || riffSize < 4 || riffSize + 8 > bytes.length) return false;
  return walkWebpChunks(bytes, 12, riffSize + 8) === true;
};

/** Whether the bytes hold a whole image of the declared type, not just its header (#80). */
const isCompleteImage = (bytes: Uint8Array, mimeType: string) => {
  if (mimeType === "image/png") return isCompletePng(bytes);
  if (mimeType === "image/jpeg") return isCompleteJpeg(bytes);
  if (mimeType === "image/gif") return isCompleteGif(bytes);
  if (mimeType === "image/webp") return isCompleteWebp(bytes);
  return false;
};

const getImageDimensions = (bytes: Uint8Array, mimeType?: string): ImageDimensions | null => {
  const normalizedType = normalizeMimeType(mimeType);
  if (normalizedType?.includes("png")) return parsePngDimensions(bytes);
  if (normalizedType?.includes("jpeg") || normalizedType?.includes("jpg")) return parseJpegDimensions(bytes);
  if (normalizedType?.includes("gif")) return parseGifDimensions(bytes);
  if (normalizedType?.includes("webp")) return parseWebpDimensions(bytes);
  return (parsePngDimensions(bytes) || parseJpegDimensions(bytes) || parseGifDimensions(bytes) || parseWebpDimensions(bytes));
};

/** Decode image bytes sent as a base64 data URL and check they are one whole image of the declared type. */
function decodeImageDataUrl(dataUrl: string, maxBytes = MAX_IMAGE_BYTES) {
  // Only image bytes returned with the response are stored. Convex's runtime cannot resolve a
  // remote URL's destination, so fetching one could not be kept off private or rebound
  // addresses; such output is refused here rather than saved as a link that later expires.
  if (!dataUrl.startsWith("data:")) {
    throw new ImageValidationError("Only image data returned with the response can be stored; remote image URLs are refused");
  }
  const matches = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!matches) throw new ImageValidationError("Invalid data URL format");
  const base64Data = matches[2];
  const maxBase64Length = Math.ceil((maxBytes * 4) / 3) + 4;
  if (base64Data.length > maxBase64Length) throw new ImageValidationError(`Image data URL exceeds ${maxBytes} byte limit`);
  const bytes = decodeBase64ToBytes(base64Data);
  const mimeType = normalizeMimeType(matches[1]);
  assertAllowedMimeType(mimeType);
  assertByteSizeWithinLimit(bytes.length, "data URL", maxBytes);
  // The declared type's parser must read the bytes, and the file must be whole, so a mislabelled,
  // non-image or truncated payload is refused.
  const dimensions = getImageDimensions(bytes, mimeType);
  if (!dimensions || !isCompleteImage(bytes, mimeType ?? "")) {
    throw new ImageValidationError(`Image data is not a readable ${mimeType}`);
  }
  return { bytes, mimeType: mimeType as string, dimensions };
}

async function storeThumbnail(ctx: ActionCtx, thumbnailUrl: string | undefined): Promise<Id<"_storage"> | undefined> {
  if (!thumbnailUrl) return undefined;
  try {
    const { bytes, mimeType } = decodeImageDataUrl(thumbnailUrl, MAX_THUMBNAIL_BYTES);
    return await ctx.storage.store(new Blob([bytes], { type: mimeType }));
  } catch (error) {
    console.warn("[verseImages] thumbnail not saved:", error instanceof Error ? error.message : String(error));
    return undefined;
  }
}

// Action to save an image from the bytes returned with the provider response (a base64 data URL). The bytes must be a readable
// image of the declared type; they are stored in Convex storage before the record is written.
export const saveImage = action({
  args: {
    ...imageFields, imageUrl: v.string(), thumbnailUrl: v.optional(v.string()),
    requestId: v.optional(v.string()), serverSecret: v.string(),
  },
  handler: async (ctx, args): Promise<{ success: true; type: string; id: Id<"verseImages"> }> => {
    const { serverSecret, imageUrl, thumbnailUrl, ...metadata } = args;
    validateServerSecret(serverSecret);
    const { generationId } = metadata;
    if (generationId) {
      const existing = await ctx.runQuery(internal.verseImages.getImageByGenerationId, { generationId });
      if (existing) return { success: true, type: "existing", id: existing._id };
    }
    const { bytes, mimeType, dimensions } = decodeImageDataUrl(imageUrl);
    const storageId = await ctx.storage.store(new Blob([bytes], { type: mimeType }));
    const thumbnailStorageId = await storeThumbnail(ctx, thumbnailUrl);
    let id: Id<"verseImages">;
    try {
      id = await ctx.runMutation(internal.verseImages.saveImageWithStorage, {
        ...metadata, storageId, thumbnailStorageId,
        provider: metadata.provider ?? deriveProvider(metadata.model),
        imageMimeType: mimeType, imageSizeBytes: bytes.length,
        imageWidth: dimensions.width, imageHeight: dimensions.height,
      });
    } catch (error) {
      // A failed mutation inserted no row: its blobs are unreferenced and safe to remove.
      await ctx.storage.delete(storageId).catch(() => {});
      if (thumbnailStorageId) await ctx.storage.delete(thumbnailStorageId).catch(() => {});
      throw error;
    }
    return { success: true, type: "storage", id };
  },
});

// ---------------------------------------------------------------- thumbnail backfill (#444)
const MAX_BACKFILL_PAGE = 100;

// One page of saved pictures without a thumbnail, oldest first, for the owner's backfill. `after` is the last page's final
// creation time, so a run walks past pictures it could not finish; a new run starts over from the pictures still without one,
// which is what makes the backfill resumable.
export const listPicturesWithoutThumbnail = query({
  args: { serverSecret: v.string(), after: v.optional(v.number()), limit: v.number() },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const limit = Math.max(1, Math.min(MAX_BACKFILL_PAGE, Math.floor(args.limit)));
    const rows = await ctx.db.query("verseImages").withIndex("by_thumbnailStorageId", (q) => {
        const missing = q.eq("thumbnailStorageId", undefined);
        return args.after === undefined ? missing : missing.gt("_creationTime", args.after);
      })
      .take(limit);
    return Promise.all(rows.map(async (image) => ({
      id: image._id, verseId: image.verseId, creationTime: image._creationTime,
      imageUrl: image.storageId ? (await ctx.storage.getUrl(image.storageId)) ?? image.imageUrl ?? null : image.imageUrl ?? null,
    })));
  },
});

export const attachThumbnail = action({
  args: { serverSecret: v.string(), imageId: v.id("verseImages"), thumbnailUrl: v.string() },
  handler: async (ctx, args): Promise<{ status: "attached" | "already" | "missing" }> => {
    validateServerSecret(args.serverSecret);
    const image = await ctx.runQuery(internal.verseImages.getImageById, { imageId: args.imageId });
    if (!image) return { status: "missing" };
    if (image.thumbnailStorageId) return { status: "already" };
    const { bytes, mimeType } = decodeImageDataUrl(args.thumbnailUrl, MAX_THUMBNAIL_BYTES);
    const thumbnailStorageId = await ctx.storage.store(new Blob([bytes], { type: mimeType }));
    const status: "attached" | "already" | "missing" = await ctx.runMutation(internal.verseImages.setThumbnail, { imageId: args.imageId, thumbnailStorageId });
    return { status };
  },
});

export const setThumbnail = internalMutation({
  args: { imageId: v.id("verseImages"), thumbnailStorageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const image = await ctx.db.get(args.imageId);
    if (!image || image.thumbnailStorageId) {
      await deleteUnreferencedThumbnail(ctx, args.thumbnailStorageId, image?.thumbnailStorageId);
      return image ? "already" as const : "missing" as const;
    }
    await ctx.db.patch(args.imageId, { thumbnailStorageId: args.thumbnailStorageId });
    return "attached" as const;
  },
});
