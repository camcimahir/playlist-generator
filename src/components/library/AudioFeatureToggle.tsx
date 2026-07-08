import type { ReactElement } from "react";

export interface AudioFeatureToggleProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly className?: string;
}

/**
 * Minimalist toggle control for optional audio-feature hydration
 * (energy, valence, tempo) prior to triggering LLM categorization.
 */
export function AudioFeatureToggle({
  checked,
  onChange,
  disabled = false,
  className = "",
}: AudioFeatureToggleProps): ReactElement {
  return (
    <label
      className={`group flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-zinc-800/80 bg-zinc-950/40 p-4 transition-colors hover:border-zinc-700 ${
        disabled ? "pointer-events-none opacity-50" : ""
      } ${className}`}
    >
      <div className="flex flex-col gap-1">
        <span className="text-sm font-semibold text-zinc-200 group-hover:text-white">
          Include sound analysis
        </span>
        <span className="text-xs leading-relaxed text-zinc-400">
          Fetch each song&apos;s energy, mood and danceability from Spotify. Recommended for the Sound and Hybrid strategies; makes loading a bit slower.
        </span>
      </div>

      <div className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-zinc-700 bg-zinc-900 transition-colors duration-200 ease-in-out">
        <input
          type="checkbox"
          className="peer sr-only"
          checked={checked}
          onChange={(e) => { onChange(e.target.checked); }}
          disabled={disabled}
          aria-label="Toggle audio feature hydration"
        />
        <span
          className={`inline-block h-4 w-4 transform rounded-full transition-transform duration-200 ease-in-out ${
            checked
              ? "translate-x-6 bg-[#1DB954] shadow-[0_0_10px_rgba(29,185,84,0.5)]"
              : "translate-x-1 bg-zinc-500"
          }`}
        />
      </div>
    </label>
  );
}
