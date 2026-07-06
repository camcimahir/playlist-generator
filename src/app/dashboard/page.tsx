import type { ReactElement } from "react";
import { Header, Footer } from "@/components/common";
import { LibraryIngestionPanel } from "@/components/library";
import { DashboardRecommendations } from "@/components/dashboard";

/**
 * Curation dashboard page rendering library ingestion status,
 * audio feature controls, and AI clustering triggers.
 */
export default function DashboardPage(): ReactElement {
  return (
    <div className="flex min-h-screen flex-col bg-black text-zinc-100 font-sans selection:bg-[#1DB954] selection:text-black">
      <Header />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-6 py-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Curation Dashboard
          </h1>
          <p className="text-sm text-zinc-400">
            Manage your Liked Songs library, hydrate audio features, and review AI clustering results.
          </p>
        </div>

        <LibraryIngestionPanel />
        <DashboardRecommendations />
      </main>
      <Footer />
    </div>
  );
}
