"use client";
import { lazy, Suspense, useId, useLayoutEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { AppearanceItem } from "@/components/spread/advanced/appearance";
import { FeedbackPromptsItem } from "@/components/spread/advanced/feedback-prompts";
import { WelcomeItem } from "@/components/spread/advanced/welcome";
import { useWorkScope } from "@/context/work-scope-context";
import { offerAdvancedSettings } from "@/lib/advanced-settings";

// Preferences apply before the menu opens. Loading a panel's code does not request its catalog.
offerAdvancedSettings("imageModel", "aspectRatio", "resolution", "answeringModel");
const imageSettings = () => import("./image-settings");
const answeringModel = () => import("./answering-model");
const passageDetails = () => import("./passage-details");
const ImageSettingsItem = lazy(imageSettings);
const AnsweringModelItem = lazy(answeringModel);
const PassageDetailsItem = lazy(passageDetails);

export interface AdvancedVerse {
  verseId: string; bookName: string; chapter: number; verseNumber: number; verseText: string;
  totalVerses: number;
}

/** Advanced: the reader choices kept out of Look because few readers need them. */
export function Advanced(verse: AdvancedVerse) {
  const [isOpen, setIsOpen] = useState(false);
  // A prose moment (the owner's prose reader) has no Ask to answer and no Bible passage to describe.
  const bible = useWorkScope() === null;
  const regionId = useId();
  useLayoutEffect(() => {
    // The menu has opened. Leave a failed speculative download for lazy() to retry on expansion.
    const panels = bible ? [imageSettings(), answeringModel(), passageDetails()] : [imageSettings()];
    void Promise.allSettled(panels);
  }, [bible]);
  return (
    <div>
      <button type="button" aria-expanded={isOpen} aria-controls={regionId} onClick={() => setIsOpen(!isOpen)}
        className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-[15px] text-ink/90 transition-colors duration-[var(--motion-fast)] hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink"
      >
        <span className="flex-1">Advanced</span>
        <ChevronDown size={16} aria-hidden="true"
          className={`text-ink/(--quiet-60) transition-transform duration-[var(--motion-fast)] motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`}
        />
      </button>
      {isOpen ? (
        <div id={regionId} role="group" aria-label="Advanced" className="space-y-1 pb-1 pt-1">
          <AppearanceItem />
          <Suspense fallback={<p role="status" className="px-3 py-2 text-sm">Loading settings…</p>}>
            <ImageSettingsItem />
            {bible ? <AnsweringModelItem /> : null}
            {bible ? <PassageDetailsItem {...verse} /> : null}
          </Suspense>
          <WelcomeItem />
          <FeedbackPromptsItem />
        </div>
      ) : null}
    </div>);
}
