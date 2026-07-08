"use client";

import { useState, type ReactElement } from "react";
import { Header, Footer } from "@/components/common";
import { LibraryIngestionPanel } from "@/components/library";
import { DashboardRecommendations } from "@/components/dashboard";
import { useSession } from "@/context/SessionContext";
import { useWindowInterceptor } from "@/hooks";

/**
 * Curation dashboard page rendering library ingestion status,
 * audio feature controls, and AI clustering triggers.
 */
export default function DashboardPage(): ReactElement {
  const session = useSession();
  const [isCategorizing, setIsCategorizing] = useState<boolean>(false);

  const isSyncing =
    session.syncStatus.phase === "authenticating" ||
    session.syncStatus.phase === "fetching-library" ||
    session.syncStatus.phase === "hydrating-features";

  const isOptimizing = session.pendingRefinements.length > 0;

  const isProcessing = isSyncing || isCategorizing || isOptimizing;

  useWindowInterceptor({
    isProcessing,
    warningMessage:
      "An active AI reorganization or library synchronization is running. Closing the page will drop your current layout progress.",
  });

  return (
    <div className="flex min-h-screen flex-col bg-black text-zinc-100 font-sans selection:bg-[#1DB954] selection:text-black">
      <Header />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-6 py-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Organize your music
          </h1>
          <p className="text-sm text-zinc-400">
            Load your songs, let the AI group them into playlists, then review and export to Spotify.
          </p>
        </div>

        <LibraryIngestionPanel onCategorizationStateChange={setIsCategorizing} />
        <DashboardRecommendations />
      </main>
      <Footer />
    </div>
  );
}

