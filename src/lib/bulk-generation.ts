import type { VerseLocation } from "@/lib/navigation";
import { CREDIT_USD } from "@/lib/image-models";

export type BulkScopeType = "verses" | "chapters" | "book";
export interface BulkScope { type: BulkScopeType; count: number; }
export interface BulkQueueItem { verseId: string; reference: string; location?: VerseLocation; order: number; attempt?: number; }
export interface BulkCostEstimate { totalCredits: number; totalUsd: number; verseCount: number; perVerseCost: number; }

export function estimateBulkCost(verseCount: number, perVerseCost: number): BulkCostEstimate {
  const totalCredits = Math.ceil(verseCount * perVerseCost);
  return { totalCredits, totalUsd: +(totalCredits * CREDIT_USD).toFixed(2), verseCount, perVerseCost };
}
