"use client";

import { useState, useEffect, useRef, type ReactElement } from "react";
import { useRouter, usePathname } from "next/navigation";
import { useSession, useSessionDispatch } from "@/context/SessionContext";
import { clearSession } from "@/context/persistence";
import type { ClusterRecommendation } from "@/types";

/**
 * SessionGuard banner component rendered inside the common Header.
 *
 * On initial mount, inspects `useSession`. If an un-exported `ClusterRecommendation`
 * exists in local persistence from a previous visit, displays a rich glassmorphic banner
 * allowing users to instantly resume curation or wipe local storage.
 */
export function SessionGuard(): ReactElement | null {
  const session = useSession();
  const dispatch = useSessionDispatch();
  const router = useRouter();
  const pathname = usePathname();

  const mountTimestampRef = useRef<number>(0);
  const hasCheckedRef = useRef<boolean>(false);
  const [detectedUnexportedRec, setDetectedUnexportedRec] = useState<ClusterRecommendation | null>(null);
  const [isDismissed, setIsDismissed] = useState<boolean>(false);

  useEffect(() => {
    if (mountTimestampRef.current === 0) {
      mountTimestampRef.current = Date.now();
    }
    if (hasCheckedRef.current) {
      return;
    }

    if (session.recommendations.length > 0) {
      hasCheckedRef.current = true;
      const unexported = session.recommendations.find((rec) => {
        const recTime = new Date(rec.createdAt).getTime();
        // Check if recommendation was authored prior to this page load (from a previous visit)
        const isFromPreviousVisit = !Number.isNaN(recTime) && recTime < mountTimestampRef.current - 1000;
        if (!isFromPreviousVisit) {
          return false;
        }
        return rec.categories.some((cat) => cat.trackIds.length > 0 && cat.exportedPlaylistId === null);
      });

      if (unexported !== undefined) {
        setDetectedUnexportedRec(unexported);
      }
    }
  }, [session.recommendations]);

  if (detectedUnexportedRec === null || isDismissed) {
    return null;
  }

  const validCategoriesCount = detectedUnexportedRec.categories.filter((c) => c.trackIds.length > 0).length;
  const totalTracksCount = detectedUnexportedRec.categories.reduce((acc, cat) => acc + cat.trackIds.length, 0);

  const handleResume = (): void => {
    dispatch({
      type: "SET_ACTIVE_RECOMMENDATION",
      payload: { recommendationId: detectedUnexportedRec.id },
    });
    setIsDismissed(true);

    if (pathname !== "/dashboard") {
      router.push("/dashboard");
    } else {
      const resultsElem = document.querySelector('[aria-label="AI Categorization Results"]');
      if (resultsElem !== null) {
        resultsElem.scrollIntoView({ behavior: "smooth" });
      }
    }
  };

  const handleWipe = (): void => {
    dispatch({ type: "RESET_SESSION" });
    clearSession();
    setIsDismissed(true);
  };

  return (
    <div
      role="region"
      aria-label="Session Recovery Banner"
      className="w-full border-t border-b border-[#1DB954]/40 bg-gradient-to-r from-emerald-950/95 via-zinc-900/95 to-black/95 px-6 py-3.5 shadow-xl shadow-[#1DB954]/10 backdrop-blur-xl animate-in slide-in-from-top-2 duration-300"
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between">
        {/* Left: Icon & Description */}
        <div className="flex items-center gap-3.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1DB954]/15 border border-[#1DB954]/30 text-[#1DB954] shadow-inner">
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#1DB954] opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#1DB954]"></span>
              </span>
              <span className="text-xs font-bold tracking-wide text-white uppercase">
                Unsaved Curation Session Detected
              </span>
            </div>
            <p className="text-xs text-zinc-300 mt-0.5">
              We found an un-exported AI curation from a previous visit ({validCategoriesCount} playlists, {totalTracksCount} tracks).
            </p>
          </div>
        </div>

        {/* Right: Actions */}
        <div className="flex items-center gap-2.5 self-end sm:self-auto">
          <button
            type="button"
            onClick={handleResume}
            className="group flex items-center gap-1.5 rounded-xl bg-[#1DB954] px-4 py-1.5 text-xs font-bold text-black transition-all duration-200 hover:bg-[#1ed760] hover:scale-[1.02] active:scale-[0.98] shadow-md shadow-[#1DB954]/20 cursor-pointer"
          >
            <span>Resume Session</span>
            <span className="transition-transform duration-200 group-hover:translate-x-0.5">→</span>
          </button>

          <button
            type="button"
            onClick={handleWipe}
            className="rounded-xl border border-zinc-700/80 bg-zinc-800/80 px-3.5 py-1.5 text-xs font-semibold text-zinc-300 transition-all duration-200 hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300 cursor-pointer"
          >
            Wipe Storage
          </button>

          <button
            type="button"
            onClick={() => setIsDismissed(true)}
            aria-label="Dismiss banner"
            className="ml-1 flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-white cursor-pointer"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
