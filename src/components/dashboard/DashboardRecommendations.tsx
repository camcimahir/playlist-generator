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
    <section aria-label="AI Categorization Results" className="mt-4 flex flex-col gap-6 animate-in fade-in-50 duration-500">
      <RecommendationPanel
        recommendation={activeRec}
        trackMap={session.tracks}
      />
    </section>
  );
}
