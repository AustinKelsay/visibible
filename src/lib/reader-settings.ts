export const READER_SETTINGS_KEY = "visibible-reader-settings";

export function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function readRecord(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(READER_SETTINGS_KEY);
    return asObject(raw ? JSON.parse(raw) : null);
  } catch {
    return {};
  }
}
