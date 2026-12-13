import { createContext } from "react";
import type { ArtStyleAvailability } from "./art-styles";
import type { ImageModel } from "./image-models";

// Only the display catalog is shared. Quotes and purchase authorization remain per request.
export type Catalog = { configured?: boolean; artStyles?: ArtStyleAvailability[]; models: ImageModel[]; };
export type CatalogCache = Map<string, Promise<Catalog>>;
export const ChapterCatalog = createContext<CatalogCache | null>(null);
