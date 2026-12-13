"use client";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import type { ChapterPictures } from "./verse-marks";

export type ChosenPicture = FunctionReturnType<typeof api.verseImages.getImageHistory>[number];
interface ChosenPictureState {
  chosen: ChosenPicture | null; choose: (picture: ChosenPicture | null) => void;
  history?: ChosenPicture[]; shown?: ChosenPicture;
}
const ChosenPictureContext = createContext<ChosenPictureState>({ chosen: null, choose: () => {} });

// Each verse mounts a fresh provider. The reader and feedback must agree on the exact version on screen.
export function ChosenPictureProvider({ verseId, current, children }: {
  verseId: string; current: ChapterPictures["current"]; children: ReactNode;
}) {
  const [chosen, choose] = useState<ChosenPicture | null>(null);
  const history = useQuery(api.verseImages.getImageHistory, current ? { verseId, artStyle: current.artStyle } : "skip");
  const value = useMemo(() => ({
    chosen, choose, history, shown: current?.imageUrl ? chosen ?? history?.find(picture => picture.id === current.id) : undefined,
  }), [chosen, history, current]);
  return <ChosenPictureContext.Provider value={value}>{children}</ChosenPictureContext.Provider>;
}

export function useChosenPicture(): ChosenPictureState { return useContext(ChosenPictureContext); }
