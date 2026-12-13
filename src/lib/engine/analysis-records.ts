import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { isOwnerOnlyWork } from "../../../convex/lib/proseWorks";
import { getConvexServerSecret } from "../convex-client";

export function analysisAccess(workId: string, serverSecret?: string): { serverSecret?: string } {
  return isOwnerOnlyWork(workId) ? { serverSecret: serverSecret ?? getConvexServerSecret() } : {};
}

export type AnalysisRecord = { source?: "generated" | "owner"; kind: string; recordId: string; version: string; inputs: Array<{ kind: string; recordId: string; version: string }>; payload: Record<string, unknown> & { kind: string } };
type AnalysisQueryClient = {
  query<Q extends FunctionReference<"query">>(query: Q, args: FunctionArgs<Q>): Promise<FunctionReturnType<Q>>;
};
export async function listAnalysisRecords(
  client: AnalysisQueryClient, workId: string, generation: number, kind: "entry" | "section" | "moment",
  serverSecret?: string,
) {
  const records: FunctionReturnType<typeof api.analysis.listActiveRecordsPage>["records"] = [];
  let cursor: string | null = null;
  do {
    const page: FunctionReturnType<typeof api.analysis.listActiveRecordsPage> = await client.query(api.analysis.listActiveRecordsPage, { workId, generation, kind, cursor, ...analysisAccess(workId, serverSecret) });
    records.push(...page.records);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return records;
}
