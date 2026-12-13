"use client";
import { useRouter as usePagesRouter } from "next/compat/router";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useMemo, type ComponentProps } from "react";

const shallowTurn = { shallow: true, scroll: false };
export const LocalVerses = createContext<{
  lookup(path: string): object | null;
  preload(slug: string, chapter: number): Promise<void>;
} | null>(null);

export function opensElsewhere(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; button: number }) {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}

export function useReaderRouter() {
  const router = useRouter();
  const pages = usePagesRouter();
  const local = useContext(LocalVerses);
  return useMemo(() => ({
    push: (href: string) => pages && local?.lookup(href) ? pages.push(href, undefined, shallowTurn) : router.push(href),
    prefetch: (href: string) => { if (!local) router.prefetch(href); },
  }), [local, router, pages]);
}

// Plain anchors keep chapter lists out of Next's route prefetch and intersection observers.
export function ReaderLink({ href, prefetch, onClick, ...props }: ComponentProps<"a"> & { href: string; prefetch?: boolean }) {
  const local = useContext(LocalVerses);
  const pages = usePagesRouter();
  if (!pages || !local) return <Link {...props} href={href} prefetch={prefetch} onClick={onClick} />;
  return <a {...props} href={href} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || opensElsewhere(event)) return;
    event.preventDefault();
    void pages.push(href, undefined, local.lookup(href) ? shallowTurn : undefined);
  }} />;
}
