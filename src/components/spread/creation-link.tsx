"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { CREATION_PATH } from "@/lib/creation-story";
import { noteTurnAway, opensElsewhere } from "@/components/spread/page-turn";

export function CreationLink({ className, children }: { className: string; children: ReactNode }) {
  return (
    <Link prefetch={false} href={CREATION_PATH} className={className}
      onClick={event => { if (!opensElsewhere(event)) noteTurnAway(); }}>
      {children}
    </Link>
  );
}
