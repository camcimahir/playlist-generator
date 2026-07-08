"use client";

import { useEffect } from "react";

/**
 * Options for configuring the window beforeunload interceptor.
 */
export interface UseWindowInterceptorOptions {
  /**
   * Whether an active processing step (categorization, optimization, or synchronization) is currently mid-flight.
   */
  readonly isProcessing: boolean;
  /**
   * Custom warning message displayed by some browsers when closing the tab during active processing.
   */
  readonly warningMessage?: string;
}

/**
 * Client-side event hook that mounts a native 'beforeunload' window event listener
 * whenever an active AI generation or library synchronization step is in progress.
 *
 * Prevents the default browser closing action and presents a browser warning notification
 * to prevent dropping current layout or categorization progress.
 */
export function useWindowInterceptor({
  isProcessing,
  warningMessage = "An active AI reorganization or library synchronization is running. Closing the page will drop your current layout progress.",
}: UseWindowInterceptorOptions): void {
  useEffect(() => {
    if (typeof window === "undefined" || !isProcessing) {
      return;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent): string => {
      event.preventDefault();
      // Modern browsers ignore custom strings and display a standard warning,
      // but setting returnValue and returning a string is required for legacy browser support.
      event.returnValue = warningMessage;
      return warningMessage;
    };

    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isProcessing, warningMessage]);
}
