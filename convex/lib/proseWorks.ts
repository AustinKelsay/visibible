export const BIBLE_WORK_ID = "bible-web";
export const PUBLIC_PROSE_WORK_IDS: readonly string[] = Object.freeze([]);

/** True for a saved image or work id that only the owner may see. */
export function isOwnerOnlyWork(workId: string | undefined): boolean {
  return workId !== undefined && workId !== BIBLE_WORK_ID && !PUBLIC_PROSE_WORK_IDS.includes(workId);
}
