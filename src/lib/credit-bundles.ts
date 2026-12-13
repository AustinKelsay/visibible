// The chooser, purchase intent and final credit all use this same offer.
export const CREDIT_BUNDLES = [{ amountUsd: 1, credits: 100 }, { amountUsd: 3, credits: 300 }] as const;
export type CreditBundle = (typeof CREDIT_BUNDLES)[number];
export const DEFAULT_BUNDLE = CREDIT_BUNDLES[1];

export function creditBundle(amountUsd: unknown) {
  return CREDIT_BUNDLES.find(bundle => bundle.amountUsd === amountUsd);
}
