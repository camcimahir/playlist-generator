"use client";

/**
 * React Context provider for the local-first `UserSession` (see
 * ARCHITECTURE.md §3 and §9). Wraps the app in `src/app/layout.tsx`.
 *
 * State and dispatch are exposed via two separate contexts
 * (`useSession` / `useSessionDispatch`) so components that only dispatch
 * actions don't re-render on every state change.
 */
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  type Dispatch,
  type ReactNode,
} from "react";
import type { UserSession } from "@/types";
import { createInitialSession, sessionReducer, type SessionAction } from "./sessionReducer";
import { flushSessionSave, loadSession, saveSessionDebounced } from "./persistence";

const SessionStateContext = createContext<UserSession | null>(null);
const SessionDispatchContext = createContext<Dispatch<SessionAction> | null>(null);

/**
 * Lazy `useReducer` initializer: returns the same fresh session during SSR
 * and the first client render. Persisted localStorage data is loaded after
 * mount so React never hydrates server "idle" markup against client
 * "ready" state.
 */
function initializeSession(): UserSession {
  return createInitialSession();
}

export interface SessionProviderProps {
  readonly children: ReactNode;
}

export function SessionProvider({ children }: SessionProviderProps): ReactNode {
  const [state, dispatch] = useReducer(sessionReducer, undefined, initializeSession);

  /**
   * Captures the exact object reference produced by the lazy initializer.
   * Because `useReducer`'s initializer runs exactly once per React tree
   * (not once per Strict Mode remount cycle), reference-comparing the
   * current state against this ref is a reliable "nothing has changed yet"
   * signal that survives React Strict Mode's double-invoke.
   *
   * Replaces the old `isInitialRender = useRef(true)` approach, which broke
   * in Strict Mode: the flag was set to `false` on the first mount, so the
   * Strict Mode remount's effect fired `saveSessionDebounced` unnecessarily.
   */
  const initialStateRef = useRef<UserSession>(state);

  /**
   * Always mirrors the latest rendered state synchronously (before any
   * effects run). The `beforeunload` listener reads from this ref so it
   * never holds a stale pre-dispatch value — even when React's async effect
   * scheduler hasn't re-run the effect yet.
   *
   * This is the fix for the confirmed primary bug:
   *   dispatch() → React re-renders → Ctrl+R pressed
   *                                    ↑ effects haven't re-run yet
   * With the old `[state]` closure, the beforeunload handler had the
   * PRE-DISPATCH state and overwrote localStorage with it (often the empty
   * initial session), producing a full session wipe on reload.
   */
  const latestStateRef = useRef<UserSession>(state);

  useEffect(() => {
    try {
      const persistedSession = loadSession();
      if (persistedSession !== null) {
        dispatch({
          type: "HYDRATE_SESSION",
          payload: { session: persistedSession },
        });
      }
    } catch (error) {
      if (typeof console !== "undefined") {
        console.warn("[SessionContext] Falling back to a fresh session.", error);
      }
    }
  }, []);

  /**
   * Keep `latestStateRef` current after every render. `useLayoutEffect`
   * (no deps → runs every render) fires synchronously after React commits
   * the DOM, before the browser paints and before `useEffect`. This means
   * the ref is always up-to-date by the time any user interaction (including
   * Ctrl+R → `beforeunload`) can physically fire. Avoids the React 19
   * `react-hooks/refs` rule that forbids writing `ref.current` in the render
   * body.
   */
  useLayoutEffect(() => {
    latestStateRef.current = state;
  });

  useEffect(() => {
    // Skip saving when state is still the object the initializer produced.
    // Reference equality is intentional: `useReducer` guarantees that any
    // dispatch returns a new object, so this is false the moment the user
    // takes any action — even in React Strict Mode's double-mount.
    if (state === initialStateRef.current) {
      return;
    }
    try {
      saveSessionDebounced(state);
    } catch (error) {
      if (typeof console !== "undefined") {
        console.warn("[SessionContext] Failed to schedule session save.", error);
      }
    }
  }, [state]);

  /**
   * Register the `beforeunload` listener exactly once with an empty
   * dependency array. The listener reads `latestStateRef.current` at call
   * time, so it always has the most current state regardless of when effects
   * last ran. This removes both the stale-closure bug and the registration
   * gaps caused by the old `[state]`-dependent re-registration on every
   * dispatch.
   */
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const handleBeforeUnload = (): void => {
      try {
        flushSessionSave(latestStateRef.current);
      } catch (error) {
        if (typeof console !== "undefined") {
          console.warn("[SessionContext] Failed to flush session on unload.", error);
        }
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, []); // intentional empty deps — latestStateRef is always current

  // Temporary development hook for DevTools console testing
  useEffect(() => {
    if (typeof window !== "undefined" && process.env.NODE_ENV === "development") {
      window.__DEV_DISPATCH__ = dispatch;
      if (typeof console !== "undefined") {
        console.log("🛠️ DevTools Ready: window.__DEV_DISPATCH__({ type: '...', payload: ... })");
      }
    }
  }, [dispatch]);

  return (
    <SessionStateContext.Provider value={state}>
      <SessionDispatchContext.Provider value={dispatch}>{children}</SessionDispatchContext.Provider>
    </SessionStateContext.Provider>
  );
}

/** Reads the current `UserSession`. Must be used within a `<SessionProvider>`. */
export function useSession(): UserSession {
  const context = useContext(SessionStateContext);
  if (context === null) {
    throw new Error("useSession must be used within a <SessionProvider>.");
  }
  return context;
}

/** Returns the stable `dispatch` function for `SessionAction`s. */
export function useSessionDispatch(): Dispatch<SessionAction> {
  const context = useContext(SessionDispatchContext);
  if (context === null) {
    throw new Error("useSessionDispatch must be used within a <SessionProvider>.");
  }
  return context;
}

// Augment the global Window interface for strict TypeScript compliance during development
declare global {
  interface Window {
    /** Temporary development hook for physical state testing via browser console. */
    __DEV_DISPATCH__?: Dispatch<SessionAction>;
  }
}
