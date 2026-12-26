"use client";
import { CREATION_PATH } from "@/lib/creation-story";
import { useId, useRef } from "react";
import { LazyBoundary, resettableLazy } from "@/components/lazy-boundary";
import Link from "next/link";
import { BookOpen, CircleUserRound, Shield, X } from "lucide-react";
import { TrackedApiDocsLink } from "@/components/api-docs-analytics";
import { useConvexEnabled } from "@/components/convex-client-provider";
import { SocialLinks } from "@/components/site-links";
import { UpdateAvailable } from "@/components/update-available";
import { Advanced } from "@/components/spread/advanced";
import { LayerPanel, useLayer, useLayers } from "@/components/spread/layers";
import { useSession } from "@/context/session-context";

export interface CornerMenuProps {
  verseId: string; bookName: string; chapter: number; verseNumber: number; verseText: string;
  totalVerses: number;
}

const FeedbackDialog = resettableLazy(() => import("../feedback"));
const ROW =
  "flex min-h-11 w-full items-center rounded-xl px-3 text-left text-[15px] text-ink/90 transition-colors duration-[var(--motion-fast)] hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink";

// The Visibible name in the spread's top-left corner, with the reader's account chip (a person and the balance) beside it, and
// the one menu it opens: the guest account (balance, Get credits, Recover credits), Send feedback, About, API documentation,
// social links and Advanced.
export function CornerMenu({ verseId, bookName, chapter, verseNumber, verseText, totalVerses }: CornerMenuProps) {
  const connected = useConvexEnabled();
  const name = useRef<HTMLButtonElement>(null);
  const menu = useLayer("corner");
  const { openLayer, openLayerById, closeLayer } = useLayers();
  const feedback = openLayer === "feedback" || openLayer === "report-picture";
  // The whole picture is for looking: the name stays, the account chip steps aside like the picture menu's chip.
  const whole = openLayer === "whole-picture";
  const describedBy = useId();
  return (
    <>
      {/* The name, and after a release the refresh icon beside it (src/components/update-available.tsx). Taps between and
          around them reach the picture. */}
      <div className="pointer-events-none absolute left-3 top-6 z-30 flex items-center gap-1.5 md:left-5 md:top-8">
        <button ref={name} type="button" aria-label="Visibible menu"
          aria-describedby={!connected || whole ? undefined : describedBy}
          aria-haspopup="dialog" aria-expanded={menu.isOpen} onClick={(event) => menu.toggle(event.currentTarget)}
          className={`pointer-events-auto flex items-center gap-2 rounded-full ${whole ? "px-3 py-1.5" : "py-1 pr-1 pl-3"} text-[15px] font-semibold tracking-tight text-white [text-shadow:0_1px_8px_rgba(0,0,0,0.6)] transition-colors duration-[var(--motion-fast)] hover:bg-black/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white`}
        >
          <span data-fades className="inline-flex items-center gap-2 font-serif text-2xl font-medium"><BookOpen size={20} strokeWidth={1.5} aria-hidden="true" />Visibible</span>
          {!connected || whole ? null : <AccountChip descriptionId={describedBy} />}
        </button>
        {/* Hidden, not unmounted, over the whole picture, so a found update is still shown when it closes. While it is
            faded it takes no taps: a first tap meant for the picture must not reload the page and lose an Ask draft. */}
        <UpdateAvailable
          data-fades
          className={`liquid-glass spread-dock relative ${whole ? "hidden" : "flex"} h-7 w-7 items-center justify-center rounded-full text-ink/90 transition-colors duration-[var(--motion-fast)] before:absolute before:-inset-1.5 before:content-[''] hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white pointer-events-auto md:in-data-[idle=true]:pointer-events-none`}
        />
      </div>
      {menu.isOpen || feedback ? (
        <div aria-hidden="true" className="fixed inset-0 z-30" onClick={() => closeLayer()} />
      ) : null}
      <LayerPanel id="corner" label="Visibible menu"
        className="absolute left-3 top-[4.25rem] z-40 max-h-[calc(100svh-5rem)] w-[min(20rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain rounded-2xl border border-ink/10 bg-reader-glass p-2 text-ink shadow-2xl outline-none backdrop-blur-2xl backdrop-saturate-150 md:left-5 md:top-[4.75rem]"
      >
        <div className="flex items-center">
          {connected ? <Account /> : <span className="flex-1 px-3 py-2 font-serif text-xl">Local edition</span>}
          <button type="button" aria-label="Close menu" onClick={menu.close}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink/70 hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-ink md:hidden"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        {connected && <>
          <Balance onGetCredits={menu.close} />
          <Link href="/recover" className={ROW}>Recover credits</Link>
          <AdminSignIn onOpen={menu.close} />
          <Divider />
          <button type="button" className={ROW} onClick={() => openLayerById("feedback", name.current)}>
            Send feedback
          </button>
          <Divider />
        </>}
        <Link prefetch={false} href={CREATION_PATH} className={ROW}>Story · In the Beginning</Link>
        <Link href="/about" className={ROW}>About</Link>
        <TrackedApiDocsLink href="/api-docs" source="corner_menu" className={ROW}>API documentation</TrackedApiDocsLink>
        <div className="flex items-center gap-1 pt-1">
          <SocialLinks iconSize={18}
            className="flex h-11 w-11 items-center justify-center rounded-full text-ink/70 transition-colors duration-[var(--motion-fast)] hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-ink"
          />
        </div>
        <Divider />
        <Advanced verseId={verseId} bookName={bookName} chapter={chapter} verseNumber={verseNumber} verseText={verseText}
          totalVerses={totalVerses} />
      </LayerPanel>
      {feedback && (
        <LazyBoundary label="Feedback" onRetry={FeedbackDialog.reset} onClose={() => closeLayer()}>
          <FeedbackDialog bookName={bookName} chapter={chapter} verseNumber={verseNumber} reportPicture={openLayer === "report-picture"} />
        </LazyBoundary>
      )}
    </>);
}

function Divider() { return <hr className="mx-3 my-1.5 border-ink/10" />; }

// The account chip beside the name: a person and the available balance, so the reader sees their credits on every spread. An
// admin sees a shield and no number; while the balance loads or cannot be read, the person alone, never a zero that is not
// theirs.
function AccountChip({ descriptionId }: { descriptionId: string }) {
  const { tier, credits, pendingCredits, accessStatus } = useSession();
  const ready = accessStatus === "ready";
  const admin = ready && tier === "admin";
  const description = !ready
    ? accessStatus === "loading" ? "Loading balance" : "Balance unavailable"
    : admin
    ? "Admin, not charged"
    : `${credits.toLocaleString("en-US")} credits${pendingCredits > 0 ? `, ${pendingCredits.toLocaleString("en-US")} held` : ""}`;
  const Icon = admin ? Shield : CircleUserRound;
  return (
    <span data-fades className="liquid-glass spread-dock flex h-7 items-center gap-1.5 rounded-full px-2 text-[13px] font-medium tabular-nums tracking-normal text-ink/90 [text-shadow:none]">
      <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
      {ready && !admin ? <span aria-hidden="true" className="pr-0.5">{credits.toLocaleString("en-US")}</span> : null}
      <span id={descriptionId} hidden>{description}</span>
    </span>);
}

function Account() {
  const { tier, accessStatus } = useSession();
  const ready = accessStatus === "ready";
  const admin = ready && tier === "admin";
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2">
      <CircleUserRound size={22} strokeWidth={1.5} aria-hidden="true" className="shrink-0 text-ink/70" />
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink/90">{!ready ? "Account" : admin ? "Admin" : "Guest"}</p>
        {ready && !admin ? <p className="text-xs text-ink/(--quiet-60)">Kept in this browser</p> : null}
      </div>
    </div>);
}

/** The balance row: credits and Get credits, or the admin state, which is never charged. */
function Balance({ onGetCredits }: { onGetCredits: () => void }) {
  const { tier, credits, pendingCredits, accessStatus, buyCredits } = useSession();
  if (accessStatus === "loading") return <p className="px-3 py-2.5 text-sm text-ink/(--quiet-60)">Loading balance…</p>;
  if (accessStatus === "unavailable") {
    return (
      <button type="button" className={ROW} onClick={() => window.location.reload()}>
        Reconnect to see your balance
      </button>
    );
  }
  if (tier === "admin") {
    return (
      <p className="flex items-center gap-2 px-3 py-2.5 text-sm text-ink/90">
        <Shield size={16} strokeWidth={2} aria-hidden="true" />
        <span>Admin · not charged</span>
      </p>);
  }
  const getCredits = () => {
    onGetCredits();
    buyCredits();
  };
  return (
    <div className="flex items-center gap-3 px-3 py-1.5">
      <p className="min-w-0 flex-1 text-sm text-ink/90">
        <span className="font-semibold tabular-nums">{credits.toLocaleString("en-US")}</span> credits
        {pendingCredits > 0 ? <span className="text-ink/(--quiet-55)"> · {pendingCredits.toLocaleString("en-US")} held</span> : null}
      </p>
      <button type="button" data-autofocus onClick={getCredits}
        className="min-h-9 shrink-0 rounded-full bg-ink px-3.5 text-sm font-medium text-paper transition-colors duration-[var(--motion-fast)] hover:bg-ink/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        Get credits
      </button>
    </div>);
}

/** Owner sign-in, after the account's own rows, only behind the existing address parameter; the credits dialog holds it. */
function AdminSignIn({ onOpen }: { onOpen: () => void }) {
  const { tier, accessStatus, buyCredits } = useSession();
  const asked = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("admin");
  if (!asked || accessStatus !== "ready" || tier === "admin") return null;
  return (<button type="button" className={ROW} onClick={() => { onOpen(); buyCredits(); }}>Admin sign-in</button>);
}
