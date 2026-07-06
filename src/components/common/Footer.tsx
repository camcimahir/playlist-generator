import type { ReactElement } from "react";
import { ConnectButton } from "./ConnectButton";

export interface FooterProps {
  readonly className?: string;
}

/**
 * Minimalist footer displaying clean architectural specs and copyright.
 */
export function Footer({ className = "" }: FooterProps): ReactElement {
  return (
    <footer
      className={`border-t border-zinc-800/80 bg-black py-12 text-xs text-zinc-500 ${className}`}
    >
      <div className="mx-auto max-w-6xl px-6">
        <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
          <div className="flex flex-col gap-1">
            <span className="font-semibold text-zinc-300">
              Spotify AI Playlists
            </span>
            <span>
              Intelligent Liked Songs curation via token-compressed LLM clustering.
            </span>
          </div>

          <div className="flex items-center gap-6 font-mono text-[11px] text-zinc-400">
            <span>Next.js App Router</span>
            <span>·</span>
            <span>Tailwind CSS v4</span>
            <span>·</span>
            <span>Strict TypeScript</span>
          </div>
        </div>

        <div className="mt-8 flex flex-col items-start justify-between border-t border-zinc-900 pt-6 sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} Spotify AI Playlists. All rights reserved.</p>
          <div className="mt-4 flex items-center gap-4 sm:mt-0">
            <ConnectButton variant="minimal" size="sm">
              Connect Spotify
            </ConnectButton>
          </div>
        </div>
      </div>
    </footer>
  );
}
