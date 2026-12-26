"use client";
import { createContext, useContext, useState, useRef, useEffect, useCallback, ReactNode } from "react";

interface GuestSessionContextType {
  sid: string | null; isLoading: boolean; error: string | null; refetch: () => Promise<void>; buyCredits: () => void;
  /** Open the credits dialog at its welcome step. The welcome opens only this way, never by itself. */
  showWelcome: () => void; isBuyModalOpen: boolean; welcomeRequested: boolean; closeBuyModal: () => void;
}

const GuestSessionContext = createContext<GuestSessionContextType | null>(null);
async function requestSession(create = false): Promise<{
  sid: string | null; status?: "missing" | "invalid"; invalidReason?: "expired" | "invalid" | "not_found";
}> {
  const response = create ? await fetch("/api/session", { method: "POST" }) : await fetch("/api/session");
  if (!response.ok) throw new Error(create ? "Failed to create session" : "Failed to fetch session");
  return response.json();
}

// Reader mounts in this document share the pending cookie exchange, never a settled identity.
let bootstrap: ReturnType<typeof requestSession> | null = null;
async function readOrCreateSession() {
  const session = await requestSession();
  return session.sid || session.status === "invalid" ? session : requestSession(true);
}

export function GuestSessionProvider({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  const [sid, setSid] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"welcome" | "credits" | null>(null);
  const pending = useRef<Promise<void> | null>(null);

  const loadSession = useCallback(async () => {
    try {
      setError(null);
      bootstrap ??= readOrCreateSession().finally(() => { bootstrap = null; });
      const { sid, status, invalidReason } = await bootstrap;
      if (!sid && status === "invalid") {
        setSid(null);
        setError(invalidReason === "expired"
          ? "Your previous session expired. Its balance record is kept on our server. Reload to start a new session, then use balance recovery for earlier credits."
          : "Your previous session could not be restored. Reload to start a new session, then use balance recovery for earlier credits.");
        return;
      }
      setSid(sid);
    } catch (err) {
      console.error("Session error:", err);
      setError(err instanceof Error ? err.message : "Session error");
    } finally {
      setIsLoading(false);
    }
  }, []);
  // Mount and focus share one request. A background refresh keeps the current identity while it runs.
  const refetch = useCallback(() => {
    if (!enabled) return Promise.resolve();
    return pending.current ??= loadSession().finally(() => { pending.current = null; });
  }, [enabled, loadSession]);
  useEffect(() => { void refetch(); }, [refetch]);

  const buyCredits = useCallback(() => setDialog("credits"), []);
  const showWelcome = useCallback(() => setDialog("welcome"), []);
  const closeBuyModal = useCallback(() => setDialog(null), []);
  return (
    <GuestSessionContext.Provider value={{
      sid, isLoading, error, refetch, buyCredits, showWelcome, closeBuyModal,
      isBuyModalOpen: dialog !== null, welcomeRequested: dialog === "welcome",
    }}>
      {children}
    </GuestSessionContext.Provider>);
}

export function useGuestSession() {
  const context = useContext(GuestSessionContext);
  if (!context) throw new Error("useGuestSession must be used within GuestSessionProvider");
  return context;
}
