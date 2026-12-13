"use client";
import { ChatModelSelector } from "@/components/chat-model-selector";
import { AdvancedItem } from "@/components/spread/advanced/item";
import { useSession } from "@/context/session-context";
import { setAdvancedSetting, useAdvancedSettings } from "@/lib/advanced-settings";
import { trackPreferenceChanged } from "@/lib/analytics";

export default function AnsweringModelItem() {
  const { answeringModel } = useAdvancedSettings();
  const { tier, credits } = useSession();
  return (
    <AdvancedItem title="Answering model">
      <ChatModelSelector value={answeringModel}
        onChange={(model) => {
          setAdvancedSetting("answeringModel", model);
          trackPreferenceChanged({ preference: "chatModel", value: model, source: "advanced", tier, hasCredits: credits > 0 });
        }}
      />
    </AdvancedItem>);
}
