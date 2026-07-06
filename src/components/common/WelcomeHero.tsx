import type { ReactElement, ReactNode } from "react";
import { ConnectButton } from "./ConnectButton";

export interface WelcomeHeroProps {
  readonly title?: string;
  readonly subtitle?: string;
  readonly ctaButton?: ReactNode;
  readonly className?: string;
}

/**
 * Minimalist hero section designed with Swiss editorial typography and sharp spacing.
 * Focuses purely on clarity, utility speed, and prominent Spotify authentication.
 */
export function WelcomeHero({
  title = "Organize your Spotify Liked Songs.",
  subtitle = "A fast, lightweight utility that categorizes massive Spotify libraries using token-compressed AI. Review by mood, era, or sonic profile, then export clean playlists in seconds.",
  ctaButton,
  className = "",
}: WelcomeHeroProps): ReactElement {
  return (
    <section
      className={`pt-20 pb-20 md:pt-32 md:pb-28 ${className}`}
      aria-labelledby="hero-heading"
    >
      <div className="mx-auto max-w-6xl px-6">
        <div className="max-w-3xl">
          {/* Subtle Utility Tag */}
          <div className="mb-6 inline-flex items-center gap-2 font-mono text-xs text-zinc-400">
            <span className="h-1.5 w-1.5 rounded-full bg-[#1DB954]" />
            <span>LIKED SONGS CURATOR · 1,000+ TRACK SUPPORT</span>
          </div>

          {/* Main Heading */}
          <h1
            id="hero-heading"
            className="text-4xl font-semibold tracking-tight text-zinc-100 sm:text-6xl sm:leading-[1.1]"
          >
            {title}
          </h1>

          {/* Subtitle / Description */}
          <p className="mt-6 text-base font-normal leading-relaxed text-zinc-400 sm:text-lg sm:leading-8">
            {subtitle}
          </p>

          {/* Actions */}
          <div className="mt-8 flex flex-wrap items-center gap-4">
            {ctaButton !== undefined ? (
              ctaButton
            ) : (
              <ConnectButton variant="primary" size="lg" />
            )}

            <a
              href="#how-it-works"
              className="inline-flex h-12 items-center justify-center rounded-md border border-zinc-800/80 bg-zinc-900/50 px-5 text-sm font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-900 hover:text-white"
            >
              How it works
            </a>
          </div>
        </div>

        {/* Minimalist Key Metrics Grid */}
        <div className="mt-20 grid grid-cols-1 border-y border-zinc-800/80 py-8 sm:grid-cols-3 sm:divide-x sm:divide-zinc-800/80">
          <div className="flex flex-col py-3 sm:py-0 sm:pr-8">
            <span className="font-mono text-2xl font-semibold tracking-tight text-zinc-100">
              1,000+ tracks
            </span>
            <span className="mt-1 text-xs text-zinc-500">
              Paginated streaming with 429 backoff
            </span>
          </div>
          <div className="flex flex-col py-3 sm:py-0 sm:px-8 border-t border-zinc-800/80 sm:border-t-0">
            <span className="font-mono text-2xl font-semibold tracking-tight text-zinc-100">
              4 lenses
            </span>
            <span className="mt-1 text-xs text-zinc-500">
              Mood, Sub-genre, Era & Sonic Profile
            </span>
          </div>
          <div className="flex flex-col py-3 sm:py-0 sm:pl-8 border-t border-zinc-800/80 sm:border-t-0">
            <span className="font-mono text-2xl font-semibold tracking-tight text-zinc-100">
              0 data loss
            </span>
            <span className="mt-1 text-xs text-zinc-500">
              Token-compressed metadata architecture
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
