"use client";

import { Suspense, useEffect, useState } from "react";
import { Stage } from "./Stage";
import { StagePlaceholder } from "./StagePlaceholder";
import { api } from "@/lib/api";
import type { Meme } from "@/lib/meme";

export function MemeStage({ onSelect }: { onSelect?: (meme: Meme) => void }) {
  const [memes, setMemes] = useState<Meme[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void api<Meme[]>("/api/memes", { signal: controller.signal })
      .then(setMemes)
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, []);
  if (error) return <p role="alert">{error} Refresh to try again.</p>;
  if (!memes) return <StagePlaceholder />;
  return (
    <Suspense fallback={<StagePlaceholder />}>
      <Stage memes={memes} onSelect={onSelect} />
    </Suspense>
  );
}
