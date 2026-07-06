import type { ReactElement } from "react";
import {
  Header,
  WelcomeHero,
  UtilityExplanation,
  FeatureHighlights,
  Footer,
} from "@/components/common";

/**
 * Minimalist, highly optimized landing page for Spotify AI Playlists.
 * Built with Swiss editorial typography, neutral dark palette, and purposeful Spotify green accents.
 */
export default function Home(): ReactElement {
  return (
    <div className="flex min-h-screen flex-col bg-black text-zinc-100 selection:bg-[#1DB954] selection:text-black font-sans">
      <Header />
      <main className="flex flex-1 flex-col">
        <WelcomeHero />
        <UtilityExplanation />
        <FeatureHighlights />
      </main>
      <Footer />
    </div>
  );
}
