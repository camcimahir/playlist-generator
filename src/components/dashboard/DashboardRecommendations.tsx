"use client";

import type { ReactElement } from "react";
import { useSession } from "@/context/SessionContext";
import { RecommendationPanel } from "./RecommendationPanel";

/**
 * Client-side container that subscribes to the user session and renders
 * the active AI cluster recommendation whenever categorization completes.
 */
export function DashboardRecommendations(): ReactElement | null {
  const session = useSession();
  const activeRec =
    session.recommendations.find((r) => r.id === session.activeRecommendationId) ??
    session.recommendations[0] ??
    null;

  if (activeRec === null) {
    return null;
  }

  return (
    <section
      id="ai-results"
      aria-label="AI Categorization Results"
      className="mt-4 flex scroll-mt-6 flex-col gap-6 animate-in fade-in-50 duration-500"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-sm font-bold text-zinc-300">
          3
        </span>
        <div>
          <h2 className="text-lg font-semibold text-white">Review &amp; export</h2>
          <p className="text-xs text-zinc-400">
            Drag songs between playlists, refine with a prompt, then send everything to Spotify
          </p>
        </div>
      </div>
      <RecommendationPanel
        recommendation={activeRec}
        trackMap={session.tracks}
      />
    </section>
  );
}
