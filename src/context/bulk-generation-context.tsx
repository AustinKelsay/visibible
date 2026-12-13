"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { LazyBoundary, resettableLazy } from "@/components/lazy-boundary";
import { useConvexAuth, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useSession } from "@/context/session-context";
import { useConvexEnabled } from "@/components/convex-client-provider";
import type { BulkScope, BulkQueueItem } from "@/lib/bulk-generation";

export type BulkGenerationStatus = "idle" | "active" | "blocked" | "paused" | "completed" | "cancelled";
export interface BulkGenerationState {
  status: BulkGenerationStatus; bulkId: Id<"bulkGenerations"> | null; totalVerses: number; completedCount: number;
  failedCount: number; skippedCount: number; totalCreditsUsed: number; currentVerseReference: string | null;
  errorMessage: string | null;
}

export interface BulkGenerationContextType {
  state: BulkGenerationState;
  startBulkGeneration: (params: {
    scope: BulkScope; scopeLabel: string; queue: BulkQueueItem[]; estimatedTotalCredits: number; modelId?: string;
    aspectRatio?: string; resolution?: string; translation: string; artStyleId?: string;
  }) => Promise<void>;
  pauseBulkGeneration: () => Promise<void>; resumeBulkGeneration: () => Promise<void>; cancelBulkGeneration: () => Promise<void>;
  dismissBulkGeneration: () => void;
}

export const DEFAULT_STATE: BulkGenerationState = {
  status: "idle", bulkId: null, totalVerses: 0, completedCount: 0, failedCount: 0,
  skippedCount: 0, totalCreditsUsed: 0, currentVerseReference: null, errorMessage: null,
};

const Runner = resettableLazy(() => import("./bulk-runner"));
const BulkGenerationContext = createContext<{
  controls: BulkGenerationContextType | null;
  request: (needed: boolean) => void;
} | null>(null);

// Only the active-job subscription runs on every visit. Keep the worker beside the
// reader so starting a job never remounts the reader and closing Contents keeps it running.
export function BulkGenerationProvider({ children }: { children: ReactNode }) {
  const { sid } = useSession();
  const enabled = useConvexEnabled();
  const { isAuthenticated } = useConvexAuth();
  const active = useQuery(api.bulkGenerations.getActive, enabled && isAuthenticated && sid ? { sid } : "skip");
  const [requested, request] = useState(false);
  const [controls, publish] = useState<BulkGenerationContextType | null>(null);
  return (
    <BulkGenerationContext.Provider value={{ controls, request }}>
      {children}
      {(active || controls || requested) && (
        <LazyBoundary label="Chapter painting" silent onRetry={Runner.reset}>
          <Runner activeBulk={active} publish={publish} />
        </LazyBoundary>
      )}
    </BulkGenerationContext.Provider>);
}

export function useBulkGeneration() {
  const context = useContext(BulkGenerationContext);
  if (!context) throw new Error("useBulkGeneration must be used within BulkGenerationProvider");
  const { controls, request } = context;
  useEffect(() => request(true), [request]);
  return controls;
}
