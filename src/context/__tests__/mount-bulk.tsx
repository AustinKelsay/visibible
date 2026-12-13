import { act, useEffect } from "react";
import type { Root } from "react-dom/client";
import { expect, vi } from "vitest";
import { BulkGenerationProvider, useBulkGeneration } from "@/context/bulk-generation-context";

export type Controls = NonNullable<ReturnType<typeof useBulkGeneration>>;

export async function mountBulk(root: Root, onReady: (controls: Controls) => void) {
  let ready = false;
  function Probe() {
    const controls = useBulkGeneration();
    useEffect(() => {
      if (controls) {
        ready = true;
        onReady(controls);
      }
    }, [controls]);
    return null;
  }
  await act(async () => root.render(<BulkGenerationProvider><Probe /></BulkGenerationProvider>));
  await act(async () => vi.dynamicImportSettled());
  expect(ready).toBe(true);
}
