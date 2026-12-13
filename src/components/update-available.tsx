"use client";
import { useEffect, useState, type ButtonHTMLAttributes } from "react";
import { RefreshCw } from "lucide-react";

export const UPDATE_CHECK_EVERY_MS = 10 * 60_000;
/** Returning to the tab asks too, but never more than once in this long. */
const MIN_CHECK_GAP_MS = 60_000;

// The deployment this page's code came from: Next.js builds the deployment ID into the client code when one is configured
// (every Vercel deployment).
function pageVersion(): string | null { return process.env.NEXT_DEPLOYMENT_ID || null; }

// Whether a newer version of the site is live than the one this page runs: it asks `/api/version` when the tab becomes visible
// or regains focus, and every few minutes while visible.
function useUpdateAvailable(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    const own = pageVersion();
    if (!own || available) return;
    let lastAsked = 0;
    let stopped = false;
    const check = async () => {
      if (document.visibilityState === "hidden" || Date.now() - lastAsked < MIN_CHECK_GAP_MS) return;
      lastAsked = Date.now();
      try {
        const response = await fetch("/api/version", { cache: "no-store" });
        if (!response.ok) return;
        const { version } = (await response.json()) as { version?: unknown };
        if (!stopped && typeof version === "string" && version && version !== own) setAvailable(true);
      } catch {
      }
    };
    const timer = setInterval(check, UPDATE_CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [available]);
  return available;
}

// A small refresh icon that appears only when a newer version of the site is live; tapping it reloads the page. It never
// reloads on its own.
export function UpdateAvailable(props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "onClick" | "children">) {
  const available = useUpdateAvailable();
  return (
    <>
      <span role="status" className="sr-only">{available ? "A newer version of Visibible is available." : ""}</span>
      {available ? (
        <button
          {...props} type="button" aria-label="Update available. Refresh to update" title="Update available. Refresh to update"
          onClick={() => window.location.reload()}>
          <span aria-hidden="true" className="relative flex">
            <RefreshCw size={15} strokeWidth={1.75} />
            <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-current" />
          </span>
        </button>
      ) : null}
    </>);
}
