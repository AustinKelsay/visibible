/** Development only. */
export function localAskEnabled() {
  const backend = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();
  return process.env.NODE_ENV === "development" &&
    (!backend || (backend === "http://127.0.0.1:3390" && process.env.NEXT_PUBLIC_LOCAL_ASK === "true"));
}
