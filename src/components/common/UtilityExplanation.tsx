import type { ReactElement } from "react";

export interface StepItem {
  readonly stepNumber: string;
  readonly title: string;
  readonly description: string;
  readonly tag?: string;
}

export interface UtilityExplanationProps {
  readonly title?: string;
  readonly subtitle?: string;
  readonly steps?: readonly StepItem[];
  readonly className?: string;
}

/**
 * Minimalist 4-step workflow explanation designed with clean borders and Swiss typography.
 * Eliminates visual noise to focus on architectural speed and reliability.
 */
export function UtilityExplanation({
  title = "How it works",
  subtitle = "Designed to organize massive Spotify collections without exceeding LLM context limits or rate limits.",
  steps,
  className = "",
}: UtilityExplanationProps): ReactElement {
  const defaultSteps: readonly StepItem[] = [
    {
      stepNumber: "01",
      title: "Paginated Library Sync",
      description:
        "Authenticate securely via Spotify OAuth (PKCE). Our backend streams and accumulates massive libraries of 1,000+ Liked Songs with automated 429 rate-limit backoff.",
      tag: "1,000+ Tracks",
    },
    {
      stepNumber: "02",
      title: "Token Compression",
      description:
        "Sending thousands of tracks to an LLM exceeds context windows. We compress track metadata into ultra-compact single-letter keys (t, a, y, g, s) and numeric indices.",
      tag: "Zero Loss",
    },
    {
      stepNumber: "03",
      title: "Multi-Lens Categorization",
      description:
        "Our engine groups your music by Mood, Sub-genre, Era, or Sonic Profile (hydrated with energy, valence, and tempo audio features). Refine via natural language chat.",
      tag: "Audio Features",
    },
    {
      stepNumber: "04",
      title: "Review & Batch Export",
      description:
        "Review AI recommendations on an interactive dashboard. Drag and drop tracks between categories, then export your selections as brand-new Spotify playlists in seconds.",
      tag: "One-Click Export",
    },
  ];

  const displaySteps = steps !== undefined ? steps : defaultSteps;

  return (
    <section
      id="how-it-works"
      className={`py-16 md:py-24 border-t border-zinc-800/80 ${className}`}
      aria-labelledby="utility-heading"
    >
      <div className="mx-auto max-w-6xl px-6">
        {/* Header */}
        <div className="max-w-2xl">
          <h2
            id="utility-heading"
            className="text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl"
          >
            {title}
          </h2>
          <p className="mt-2 text-sm text-zinc-400 sm:text-base">
            {subtitle}
          </p>
        </div>

        {/* Minimalist Bordered Grid */}
        <div className="mt-12 grid grid-cols-1 rounded-xl border border-zinc-800/80 bg-zinc-950/40 sm:grid-cols-2 lg:grid-cols-4 sm:divide-x sm:divide-zinc-800/80 divide-y sm:divide-y-0">
          {displaySteps.map((step) => (
            <div
              key={step.stepNumber}
              className="flex flex-col justify-between p-6 transition-colors hover:bg-zinc-900/40"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-zinc-500">
                    {step.stepNumber}
                  </span>
                  {step.tag !== undefined && (
                    <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500 border border-zinc-800 px-2 py-0.5 rounded">
                      {step.tag}
                    </span>
                  )}
                </div>

                <h3 className="mt-6 text-base font-semibold text-zinc-200">
                  {step.title}
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-zinc-400 sm:text-sm sm:leading-6">
                  {step.description}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
