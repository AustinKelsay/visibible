import { feedbackFields } from "./schema";
import { mutation } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { validateServerSecret } from "./_helpers/auth";
import { openReaderReport } from "./_helpers/attention";
import { artStyleOf } from "./verseImages";

export const submitFeedback = mutation({
  args: { ...feedbackFields, serverSecret: v.string() },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const kind = args.kind ?? "general";
    // Basic validation - message must not be empty
    const trimmedMessage = args.message.trim();
    if (!trimmedMessage) throw new Error("Feedback message cannot be empty");
    // Limit message length (prevent abuse)
    if (trimmedMessage.length > 5000) throw new Error("Feedback message too long (max 5000 characters)");
    const now = Date.now();
    if (kind === "image") {
      // The report is about the exact saved image; nothing the client says about it is trusted.
      const imageId = ctx.db.normalizeId("verseImages", args.imageContext?.imageId ?? "");
      const image = imageId ? await ctx.db.get(imageId) : null;
      // A ConvexError keeps its data in production, where a plain Error's message is redacted.
      if (!imageId || !image) throw new ConvexError({ code: "UNKNOWN_IMAGE", message: "Unknown image" });
      const resolvedImage = {
        verseId: image.verseId, artStyle: artStyleOf(image), engine: image.engine, translationId: image.translationId,
        workId: image.provenance?.workId, momentId: image.provenance?.momentId, provenanceKnown: image.provenance !== undefined,
      };
      const { id: attentionId, reopened } = await openReaderReport(ctx, { workId: resolvedImage.workId ?? "bible-web", imageId, message: trimmedMessage });
      await ctx.db.insert("feedback", {
        message: trimmedMessage, sid: args.sid, verseContext: args.verseContext, userAgent: args.userAgent, createdAt: now,
        kind, imageId, resolvedImage, attentionId,
      });
      return { success: true, kind, attentionId, reopened, artStyle: resolvedImage.artStyle };
    }
    await ctx.db.insert("feedback", {
      message: trimmedMessage, sid: args.sid, verseContext: args.verseContext, imageContext: args.imageContext,
      userAgent: args.userAgent, createdAt: now, kind,
    });
    return { success: true, kind };
  },
});
