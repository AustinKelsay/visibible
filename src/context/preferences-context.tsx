"use client";
import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import { READER_SETTINGS_KEY, asObject, readRecord } from "@/lib/reader-settings";
import { TRANSLATION_COOKIE } from "@/lib/reader-cookies";
import { useRouter } from "next/navigation";
import { Translation, DEFAULT_TRANSLATION, TRANSLATIONS } from "@/lib/bible-api";
import { DEFAULT_ART_STYLE, isArtStyleId } from "@/lib/art-styles";
import { trackPreferenceChanged, type PreferenceChangeSource } from "@/lib/analytics";
import { useSession } from "@/context/session-context";

/** The words page's text size (Look): three steps, applied to the words page only. */
export type TextSize = "small" | "medium" | "large";
export const TEXT_SIZES: readonly TextSize[] = ["small", "medium", "large"];
export const DEFAULT_TEXT_SIZE: TextSize = "medium";
interface PreferencesContextType {
  translation: Translation;
  setTranslation: (translation: Translation, source?: PreferenceChangeSource) => void;
  translationInfo: typeof TRANSLATIONS[Translation];
  /** The art style to paint and show in (Look); stored as chosen, never rewritten by what a work offers. */
  artStyle: string;
  setArtStyle: (styleId: string, source?: PreferenceChangeSource) => void;
  textSize: TextSize;
  setTextSize: (size: TextSize, source?: PreferenceChangeSource) => void;
  autoGenerate: boolean;
  setAutoGenerate: (enabled: boolean, source?: PreferenceChangeSource) => void;
}

const PreferencesContext = createContext<PreferencesContextType | null>(null);

/** The old reader's record: ignored and removed, never migrated. */
const OLD_SETTINGS_KEY = "visibible-preferences";
const YEAR_SECONDS = 31536000;
type ReaderSettings = Pick<PreferencesContextType, "translation" | "artStyle" | "textSize" | "autoGenerate">;
const DEFAULT_SETTINGS: ReaderSettings = {
  translation: DEFAULT_TRANSLATION, artStyle: DEFAULT_ART_STYLE, textSize: DEFAULT_TEXT_SIZE, autoGenerate: false,
};

function readSettings(): ReaderSettings {
  const record = readRecord();
  const look = asObject(record.look);
  return {
    translation: readTranslationCookie(),
    artStyle: isArtStyleId(look.artStyle) ? look.artStyle : DEFAULT_ART_STYLE,
    textSize: TEXT_SIZES.find(size => size === look.textSize) ?? DEFAULT_TEXT_SIZE,
    autoGenerate: record.autoGenerate === true,
  };
}

function readTranslationCookie(): Translation {
  const prefix = `${TRANSLATION_COOKIE}=`;
  const value = document.cookie.split("; ").find((row) => row.startsWith(prefix))?.slice(prefix.length);
  return value && Object.prototype.hasOwnProperty.call(TRANSLATIONS, value) ? (value as Translation) : DEFAULT_TRANSLATION;
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<ReaderSettings | null>(null);
  const router = useRouter();
  const { tier, credits } = useSession();
  useEffect(() => {
    try {
      localStorage.removeItem(OLD_SETTINGS_KEY);
    } catch { /* Storage may be blocked. */ }
    const timer = setTimeout(() => {
      const saved = readSettings();
      setSettings(current => current ?? saved);
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  // A choice made before hydration wins. Merge batched changes even if storage is blocked.
  const update = (change: Partial<ReaderSettings>) => {
    const initial = settings ?? readSettings();
    setSettings(current => ({ ...(current ?? initial), ...change }));
    if (change.translation) {
      document.cookie = `${TRANSLATION_COOKIE}=${change.translation}; path=/; max-age=${YEAR_SECONDS}; SameSite=Lax`;
      return;
    }
    try {
      const existing = readRecord();
      const { autoGenerate, ...look } = change;
      localStorage.setItem(READER_SETTINGS_KEY, JSON.stringify({
        ...existing, version: 1, look: { ...asObject(existing.look), ...look },
        ...(autoGenerate === undefined ? {} : { autoGenerate }),
      }));
    } catch { /* The choice still applies for this visit. */ }
  };
  const track = (preference: Parameters<typeof trackPreferenceChanged>[0]["preference"], value: string, source: PreferenceChangeSource) => {
    trackPreferenceChanged({ preference, value, source, tier, hasCredits: credits > 0 });
  };
  // The cookie is what the server renders from; refresh so the words page shows the new translation.
  const setTranslation = (next: Translation, source: PreferenceChangeSource = "unknown") => {
    update({ translation: next });
    track("translation", next, source);
    router.refresh();
  };
  const setArtStyle = (styleId: string, source: PreferenceChangeSource = "unknown") => {
    if (!isArtStyleId(styleId)) return;
    update({ artStyle: styleId });
    track("artStyle", styleId, source);
  };
  const setTextSize = (size: TextSize, source: PreferenceChangeSource = "unknown") => {
    if (!TEXT_SIZES.includes(size)) return;
    update({ textSize: size });
    track("textSize", size, source);
  };
  const setAutoGenerate = (enabled: boolean, source: PreferenceChangeSource = "unknown") => {
    update({ autoGenerate: enabled });
    track("autoGenerate", enabled ? "on" : "off", source);
  };
  const shown = settings ?? DEFAULT_SETTINGS;
  return (
    <PreferencesContext.Provider value={{
      ...shown, translationInfo: TRANSLATIONS[shown.translation], setTranslation, setArtStyle, setTextSize, setAutoGenerate,
    }}>
      {children}
    </PreferencesContext.Provider>);
}

export function usePreferences() {
  const context = useContext(PreferencesContext);
  if (!context) throw new Error("usePreferences must be used within PreferencesProvider");
  return context;
}
