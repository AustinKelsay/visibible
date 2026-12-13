import manifest from "@/data/paintings.json";

export const illustratedChapters = Object.entries(manifest).map(([key, verses]) => {
  const split = key.lastIndexOf("-");
  return { slug: key.slice(0, split), chapter: Number(key.slice(split + 1)), verses };
});

export const bundledBooks = new Set(illustratedChapters.map(({ slug }) => slug));
export function bundledChapters(book: string) {
  return new Set(illustratedChapters.filter(({ slug }) => slug === book).map(({ chapter }) => chapter));
}

const ids = new Set(illustratedChapters.flatMap(({ slug, chapter, verses }) => verses.map(verse => `${slug}-${chapter}-${verse}`)));

export function bundledPicture(id: string) {
  if (!ids.has(id)) return null;
  return { id, imageUrl: `/paintings/${id}.webp`, thumbnailUrl: `/paintings/thumbs/${id}.webp`, artStyle: "classical" };
}
