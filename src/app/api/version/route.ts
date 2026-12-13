import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export function GET(): NextResponse {
  const version = process.env.NEXT_DEPLOYMENT_ID || process.env.VERCEL_DEPLOYMENT_ID || null;
  return NextResponse.json({ version }, { headers: { "Cache-Control": "no-store" } });
}
