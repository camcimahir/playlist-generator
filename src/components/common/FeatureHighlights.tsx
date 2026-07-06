import type { ReactElement } from "react";

export interface HighlightCard {
  readonly title: string;
  readonly description: string;
  readonly badge?: string;
}

export interface FeatureHighlightsProps {
  readonly title?: string;
  readonly subtitle?: string;
  readonly highlights?: readonly HighlightCard[];
  readonly className?: string;
}

/**
 * Minimalist technical feature highlights focusing on architectural precision and speed.
 */
export function FeatureHighlights({
  title = "Architected for speed and sonic precision.",
  subtitle = "Built with strict TypeScript, zero implicit any, and robust resilience against rate limits.",
  highlights,
  className = "",
}: FeatureHighlightsProps): ReactElement {
  const defaultHighlights: readonly HighlightCard[] = [
    {
      title: "Deep Sonic Analysis",
      description:
        "Hydrates tracks with Spotify's audio-features endpoint—analyzing energy, valence, danceability, and tempo to cluster songs that truly sound like they belong together.",
      badge: "Audio Features API",
    },
    {
      title: "Local-First Persistence",
      description:
        "Never lose curation progress. Our session reducer automatically syncs state to debounced localStorage, allowing instant recovery without re-fetching Spotify.",
      badge: "Zero-Latency Resume",
    },
    {
      title: "Conversational Refinement",
      description:
        "Not satisfied with the initial breakdown? Send natural language prompts back to the LLM (e.g., 'Separate the 90s grunge from modern indie rock').",
      badge: "Natural Language",
    },
  ];

  const displayHighlights = highlights !== undefined ? highlights : defaultHighlights;

  return (
    <section
      id="architecture"
      className={`py-16 md:py-24 border-t border-zinc-800/80 ${className}`}
      aria-labelledby="features-heading"
    >
      <div className="mx-auto max-w-6xl px-6">
        <div className="max-w-2xl">
          <h2
            id="features-heading"
            className="text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl"
          >
            {title}
          </h2>
          <p className="mt-2 text-sm text-zinc-400 sm:text-base">
            {subtitle}
          </p>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-3">
          {displayHighlights.map((item, index) => (
            <div
              key={index}
              className="flex flex-col justify-between rounded-xl border border-zinc-800/80 bg-zinc-950/40 p-6 transition-colors hover:border-zinc-700 hover:bg-zinc-900/30"
            >
              <div>
                {item.badge !== undefined && (
                  <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                    {item.badge}
                  </span>
                )}
                <h3 className="mt-3 text-base font-semibold text-zinc-200">
                  {item.title}
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-zinc-400 sm:text-sm sm:leading-6">
                  {item.description}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
