import { track } from "@vercel/analytics";
import type { ChatErrorType, CreditsModalOpenedStep, CreditsModalState } from "@/lib/analytics-event-utils";

type BaseProps = { tier: "paid" | "admin"; hasCredits: boolean; };
export type PreferenceChangeSource = "translation_selector" | "spread_paint_switch" | "look" | "advanced" | "unknown";
export type GenerationTriggerSource = "auto_generate" | "spread_paint" | "spread_retry" | "picture_menu_paint" | "picture_menu_retry";
export type CreditsFrictionSource = GenerationTriggerSource | "ask_submit" | "contents_paint";

type VerseViewProps = BaseProps & { book: string; chapter: number; verse: number; testament: "old" | "new"; translation: string; };

export type AskOpenSource = "words_page" | "dock";
type AskOpenedProps = BaseProps & { source: AskOpenSource; };
type AskQuestionSentProps = BaseProps & { source: "suggestion" | "field"; messageCount: number; };
type ChatErrorShownProps = BaseProps & { variant: "ask"; chatModel: string; errorType: ChatErrorType; hasContext: boolean; };
type ImageGeneratedProps = ImageGenerationStartedProps & { durationMs?: number };
type ImageGenerationStartedProps = BaseProps & {
  imageModel: string; aspectRatio: string; resolution: string; generationNumber: number; artStyle?: string;
  source: GenerationTriggerSource;
};

type CreditsInsufficientProps = BaseProps & { feature: "image" | "chat"; source: CreditsFrictionSource; requiredCredits?: number; };
type GenerationErrorProps = BaseProps & { imageModel: string; errorType: string; source: GenerationTriggerSource; artStyle?: string; };
type CreditsModalOpenedProps = BaseProps & { step: CreditsModalOpenedStep; };
type CreditsModalClosedProps = BaseProps & {
  step: CreditsModalOpenedStep; state: CreditsModalState; hadInvoice: boolean; timeOpenSeconds: number;
};

type InvoiceCreatedProps = BaseProps & { amountUsd: number; };
type InvoiceAmountProps = BaseProps & { amountUsd: number; credits: number; };
type InvoiceAgeProps = BaseProps & { invoiceAgeSeconds: number; };
type PreferenceChangedProps = BaseProps & {
  preference:
    | "translation"
    | "imageModel"
    | "chatModel"
    | "imageAspectRatio"
    | "imageResolution"
    | "artStyle"
    | "textSize"
    | "autoGenerate"
    | "feedbackPrompts"
    | "appearance";
  value: string; source: PreferenceChangeSource;
};

type FeedbackSubmittedProps = BaseProps & {
  hasContext: boolean; hasImageContext: boolean; kind?: "general" | "image"; artStyle?: string;
};

type FeedbackPromptInteractionProps = BaseProps & { action: "shown" | "clicked" | "dismissed"; visitCount: number; };
type LookOpenedProps = BaseProps & {
  /** The control that opened Look: the dock's "Aa" (computer or phone) or the translation name on the words page. */
  source: "dock" | "translation_name";
};

type PictureMenuOpenedProps = BaseProps & { pictureCount: number; };
type ContentsOpenedProps = BaseProps & { book: string; chapter: number; verse: number; };
type ApiDocsViewedProps = BaseProps & { page: "api-docs"; };
type ApiDocsLinkClickedProps = BaseProps & {
  source: "hero_cta" | "quick_link" | "footer" | "corner_menu";
  href: string; target: "internal" | "external" | "api";
};

export type VerseNavigationSource = "keyboard" | "dock" | "swipe" | "mark" | "contents" | "play_on";
type VerseNavigationProps = BaseProps & {
  book: string; chapter: number; verse: number; direction: "prev" | "next" | "jump"; source: VerseNavigationSource;
  targetUrl: string;
};

/** The map experiment (#532): which verse, and what kind of setting its map shows. */
type MapLinkProps = BaseProps & { book: string; chapter: number; verse: number; inherited: boolean; debated: boolean; };

/** What a reader did on the open map (#556): the one list the map and its event share. */
export type MapExploration =
  | { action: "zoom"; step: "here" | "land" | "world" }
  | { action: "chapter"; direction: "before" | "after" | "current" | "list" }
  | { action: "view"; view: "then" | "today" }
  | { action: "all_chapters" };

/** Exploring the open map (#556): the verse, and what the reader did. */
type MapExploredProps = BaseProps & { reference: string; } & MapExploration;
type WholePictureOpenedProps = BaseProps & { book: string; chapter: number; verse: number; imageId?: string; };

function event<T extends Parameters<typeof track>[1]>(name: string) { return (props: T) => track(name, props); }
export const trackVerseView = event<VerseViewProps>("verse_view");
export const trackAskOpened = event<AskOpenedProps>("ask_opened");
export const trackAskQuestionSent = event<AskQuestionSentProps>("ask_question_sent");
export const trackChatErrorShown = event<ChatErrorShownProps>("chat_error_shown");
export const trackImageGenerated = event<ImageGeneratedProps>("image_generated");
export const trackImageGenerationStarted = event<ImageGenerationStartedProps>("image_generation_started");
export const trackCreditsInsufficient = event<CreditsInsufficientProps>("credits_insufficient");
export const trackGenerationError = event<GenerationErrorProps>("generation_error");
export const trackCreditsModalOpened = event<CreditsModalOpenedProps>("credits_modal_opened");
export const trackCreditsModalClosed = event<CreditsModalClosedProps>("credits_modal_closed");
export const trackInvoiceCreated = event<InvoiceCreatedProps>("invoice_created");
export const trackInvoiceCopied = event<InvoiceAmountProps>("invoice_copied");
export const trackPaymentCompleted = event<InvoiceAmountProps>("payment_completed");
export const trackPaymentExpired = event<InvoiceAgeProps>("payment_expired");
export const trackInvoiceCancelled = event<InvoiceAgeProps>("invoice_cancelled");
export const trackPreferenceChanged = event<PreferenceChangedProps>("preference_changed");
export const trackFeedbackSubmitted = event<FeedbackSubmittedProps>("feedback_submitted");
export const trackFeedbackPromptInteraction = event<FeedbackPromptInteractionProps>("feedback_prompt_interaction");
export const trackContentsOpened = event<ContentsOpenedProps>("contents_opened");
export const trackLookOpened = event<LookOpenedProps>("look_opened");
export const trackPictureMenuOpened = event<PictureMenuOpenedProps>("picture_menu_opened");
export const trackApiDocsViewed = event<ApiDocsViewedProps>("api_docs_viewed");
export const trackApiDocsLinkClicked = event<ApiDocsLinkClickedProps>("api_docs_link_clicked");
export const trackVerseNavigation = event<VerseNavigationProps>("verse_navigation");
export const trackWholePictureOpened = event<WholePictureOpenedProps>("whole_picture_opened");
export const trackMapLinkShown = event<MapLinkProps>("map_link_shown");
export const trackMapOpened = event<MapLinkProps>("map_opened");
export const trackMapExplored = event<MapExploredProps>("map_explored");

export const trackStory = event<{ story: "in-the-beginning"; action: "start" | "resume" | "finish" | "share" }>("story_action");
