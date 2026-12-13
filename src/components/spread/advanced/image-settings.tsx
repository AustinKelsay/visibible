"use client";
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { AdvancedItem } from "@/components/spread/advanced/item";
import { useSession } from "@/context/session-context";
import { imageModelsUrl, useWorkScope } from "@/context/work-scope-context";
import { setAdvancedSetting, useAdvancedSettings } from "@/lib/advanced-settings";
import { trackPreferenceChanged } from "@/lib/analytics";
import {
  ASPECT_RATIOS, RESOLUTIONS, getEstimatedCreditsCostForResolution, imageCapabilities, isImageModelSelectable,
  normalizeResolutionForModel, resolutionChoice, shortImageModelName, soleImageModel, type ImageAspectRatio,
  type ImageModel, type ImageResolution,
} from "@/lib/image-models";

const OPTION =
  "flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm transition-colors duration-[var(--motion-fast)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink";

function ImageOption({ label, selected, available, onSelect, detail }: {
  label: string; selected: boolean; available: boolean; onSelect: () => void; detail?: string;
}) {
  return (
    <button type="button" role="radio" aria-checked={selected} aria-disabled={!available}
      onClick={() => available && onSelect()}
      className={`${OPTION} ${available ? "text-ink/90 hover:bg-ink/10" : "cursor-not-allowed text-ink/(--quiet-45)"}`}>
      <Check size={14} aria-hidden="true" className={`shrink-0 ${selected ? "" : "invisible"}`} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail && <span className="shrink-0 text-xs text-ink/(--quiet-55)">{detail}</span>}
    </button>);
}

export default function ImageSettingsItem() {
  const { imageModel, aspectRatio, resolution } = useAdvancedSettings();
  const { tier, credits } = useSession();
  const catalogUrl = imageModelsUrl(useWorkScope());
  // The catalog as read for one address, so another work's catalog never shows while this one loads.
  const [catalog, setCatalog] = useState<{ url: string; models: ImageModel[]; failed: boolean } | null>(null);
  const current = catalog?.url === catalogUrl ? catalog : null;
  const models = current ? current.models : null;
  const failed = current?.failed ?? false;
  useEffect(() => {
    let cancelled = false;
    fetch(catalogUrl, { cache: "no-store" }).then((res) => res.json()).then((data) => {
        if (cancelled) return;
        const loaded = Array.isArray(data.models) && data.models.length > 0;
        setCatalog({ url: catalogUrl, models: loaded ? data.models : [], failed: !loaded });
      })
      .catch(() => {
        if (!cancelled) setCatalog({ url: catalogUrl, models: [], failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [catalogUrl]);
  const selected = models?.find((model) => model.id === imageModel);
  const price = (cost: number | null) => tier !== "admin" && cost !== null ? `About ${cost} credits` : undefined;
  const track = (preference: "imageModel" | "imageAspectRatio" | "imageResolution", value: string) =>
    trackPreferenceChanged({ preference, value, source: "advanced", tier, hasCredits: credits > 0 });
  const chooseModel = (model: ImageModel) => {
    setAdvancedSetting("imageModel", model.id);
    const nextResolution = normalizeResolutionForModel(model.id, resolution);
    if (nextResolution !== resolution) setAdvancedSetting("resolution", nextResolution);
    track("imageModel", model.id);
  };
  const aspectRatios = imageCapabilities(imageModel)?.aspectRatios ?? (Object.keys(ASPECT_RATIOS) as ImageAspectRatio[]);
  const sole = models ? soleImageModel(models, imageModel) : null;
  return (
    <AdvancedItem title="Image settings">
      <p className="px-3 pb-1 text-xs text-ink/(--quiet-60)">For the next pictures painted.</p>
      <p id="advanced-image-model" className="px-3 pt-1 text-sm font-medium text-ink/85">Model</p>
      {models === null && !failed ? (
        <p className="px-3 py-2 text-sm text-ink/(--quiet-60)">Loading models…</p>
      ) : failed && !models?.length ? (
        <p className="px-3 py-2 text-sm text-ink/(--quiet-60)">The model list is unavailable. Reopen to try again.</p>
      ) : sole ? (
        <p className="px-3 py-2 text-sm text-ink/90">{shortImageModelName(sole.name)}</p>
      ) : (
        <div role="radiogroup" aria-labelledby="advanced-image-model">
          {models!.map((model) => {
            const available = isImageModelSelectable(model);
            return <ImageOption key={model.id} label={shortImageModelName(model.name)} selected={model.id === imageModel}
              available={available} onSelect={() => chooseModel(model)}
              detail={available ? price(getEstimatedCreditsCostForResolution(model, resolution)) : "Unavailable"} />;
          })}
          {models && models.length > 0 && !selected ? (
            <p className="px-3 py-1 text-xs text-ink/(--quiet-60)">The chosen model is unavailable. Choose another.</p>
          ) : null}
          {selected && !isImageModelSelectable(selected) && selected.unavailableReason ? (
            <p className="px-3 py-1 text-xs text-ink/(--quiet-60)">{selected.unavailableReason}</p>
          ) : null}
        </div>
      )}
      <p id="advanced-aspect-ratio" className="px-3 pt-2 text-sm font-medium text-ink/85">Aspect ratio</p>
      <div role="radiogroup" aria-labelledby="advanced-aspect-ratio">
        {(Object.keys(ASPECT_RATIOS) as ImageAspectRatio[]).map((ratio) => {
          const available = aspectRatios.includes(ratio);
          return <ImageOption key={ratio} label={ASPECT_RATIOS[ratio].label} selected={ratio === aspectRatio}
            available={available} detail={available ? undefined : "Not available"}
            onSelect={() => {
              if (ratio === aspectRatio) return;
              setAdvancedSetting("aspectRatio", ratio);
              track("imageAspectRatio", ratio);
            }} />;
        })}
      </div>
      <p id="advanced-resolution" className="px-3 pt-2 text-sm font-medium text-ink/85">Resolution</p>
      <div role="radiogroup" aria-labelledby="advanced-resolution">
        {(Object.keys(RESOLUTIONS) as ImageResolution[]).map((option) => {
          const { available, cost } = resolutionChoice(imageModel, selected, option);
          return <ImageOption key={option} label={RESOLUTIONS[option].label} selected={option === resolution}
            available={available} detail={available ? price(cost) : "Not available"}
            onSelect={() => {
              if (option === resolution) return;
              setAdvancedSetting("resolution", option);
              track("imageResolution", option);
            }} />;
        })}
      </div>
    </AdvancedItem>);
}
