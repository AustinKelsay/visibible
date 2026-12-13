import { ConvexHttpClient } from "convex/browser";

let client: ConvexHttpClient | null = null;

export function getConvexServerSecret(): string {
  const secret = process.env.CONVEX_SERVER_SECRET;
  if (!secret) throw new Error("CONVEX_SERVER_SECRET environment variable is required");
  return secret;
}

export function getConvexClient(): ConvexHttpClient | null {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convexUrl) return null;
  if (!client) client = new ConvexHttpClient(convexUrl);
  return client;
}
