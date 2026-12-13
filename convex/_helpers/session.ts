import type { QueryCtx } from "../_generated/server";

export function sessionBySid(ctx: QueryCtx, sid: string) {
  return ctx.db.query("sessions").withIndex("by_sid", q => q.eq("sid", sid));
}
