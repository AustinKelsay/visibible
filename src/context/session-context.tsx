"use client";
import { useState, createContext, useContext, type ReactNode } from "react";
import { LazyBoundary, resettableLazy } from "@/components/lazy-boundary";
import { useConvexAuth, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useGuestSession } from "./guest-session-context";

type SessionContextType = ReturnType<typeof useGuestSession> & {
  /** Stable owner of local drafts during wallet reconnects. Only sid indicates wallet access. */
  guestSid: string | null;
  tier: "paid" | "admin"; credits: number; pendingCredits: number; accessStatus: "loading" | "ready" | "unavailable";
};
const SessionContext = createContext<SessionContextType | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const guest = useGuestSession();
  const auth = useConvexAuth();
  const result = useQuery(api.guestAuth.current, auth.isAuthenticated ? {} : "skip");
  const isLoading = guest.isLoading || auth.isLoading || (auth.isAuthenticated && result === undefined);
  const wallet = auth.isAuthenticated && result?.sid === guest.sid ? result : null;
  const error = guest.error ?? (!isLoading && !wallet ? "Session access is unavailable or expired. Reload to reconnect." : null);
  return (
    <SessionContext.Provider value={{
      ...guest, guestSid: guest.sid, sid: wallet?.sid ?? null, credits: wallet?.credits ?? 0,
      pendingCredits: wallet?.pendingCredits ?? 0,
      tier: wallet?.tier === "admin" ? "admin" : "paid",
      isLoading, error,
      accessStatus: isLoading ? "loading" : wallet ? "ready" : "unavailable",
    }}>
      {children}
    </SessionContext.Provider>);
}

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error("useSession must be used within SessionProvider");
  return context;
}
// Keep the dialog mounted after first use so an unexpired invoice survives dismissal.
const Credits = resettableLazy(() => import("@/components/buy-credits-modal").then(m => ({ default: m.BuyCreditsModal })));
export function CreditsDialog() {
  const { isBuyModalOpen, closeBuyModal, sid } = useGuestSession();
  const [opened, setOpened] = useState(false);
  if (!opened && isBuyModalOpen) setOpened(true);
  return opened ? (
    <LazyBoundary label="Credits" visible={isBuyModalOpen} onRetry={Credits.reset} onClose={closeBuyModal}>
      <Credits key={sid} />
    </LazyBoundary>
  ) : null;
}
