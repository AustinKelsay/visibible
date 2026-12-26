"use client";
import { useSelectedLayoutSegment } from "next/navigation";
import { AppShell } from "@/components/app-shell";

// The session providers can resume a queued painting job on mount. Illustrated
// stories use bundled art and must never start that work, even on a return visit.
export function Providers({ children }: { children: React.ReactNode }) {
  const segment = useSelectedLayoutSegment();
  return segment === "stories" ? children : <AppShell>{children}</AppShell>;
}
