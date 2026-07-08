"use client";

import React from "react";
import { useSession, useSessionDispatch } from "@/context/SessionContext";

export interface CustomizationPanelProps {
  readonly disabled?: boolean;
  readonly className?: string;
}

/**
 * A visually polished customization panel for adjusting AI categorization behavior.
 * Features the "Strict AI Matching" toggle switch that controls whether the AI
 * operates in High Precision (strict exclusion) or High Recall (forced distribution) mode.
 */
export function CustomizationPanel({
  disabled = false,
  className = "",
}: CustomizationPanelProps): React.JSX.Element {
  const session = useSession();
  const dispatch = useSessionDispatch();

  // Strict mode defaults to true per ARCHITECTURE and data model specifications
  const strictMode = session.customParams.strictMode ?? true;

  const handleToggle = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const checked = e.target.checked;
    dispatch({
      type: "SET_CUSTOM_PARAMS",
      payload: {
        params: {
          strictMode: checked,
        },
      },
    });
  };

  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 transition-all hover:border-zinc-700/80 hover:bg-zinc-900/60 ${className}`}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <span className="text-sm font-medium text-zinc-200">
            Strict AI Matching
          </span>
          <span
            className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider transition-colors ${
              strictMode
                ? "bg-[#1DB954]/20 text-[#1DB954]"
                : "bg-purple-500/20 text-purple-400"
            }`}
          >
            {strictMode ? "High Precision" : "High Recall"}
          </span>
        </div>

        <label className="relative inline-flex items-center cursor-pointer">
          <input
            type="checkbox"
            checked={strictMode}
            disabled={disabled}
            onChange={handleToggle}
            className="sr-only peer"
            aria-label="Strict AI Matching"
          />
          <div className="w-11 h-6 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#1DB954] peer-disabled:opacity-50 peer-disabled:cursor-not-allowed" />
        </label>
      </div>

      <p className="text-[11px] leading-relaxed text-zinc-400">
        ON: Only categorizes songs that are a perfect thematic match (leaves
        unrelated songs unassigned). OFF: Forced distribution; attempts to
        find a logical home for every song in your library.
      </p>
    </div>
  );
}
