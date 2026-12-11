import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { invalidateApiCache } from "../config/api";
import { onboardingApi } from "../services/onboardingApi";
import type { OnboardingState } from "../types";

/**
 * The "Getting started" list and wizard state for the signed-in person, kept in Layout so it
 * shows on every tab. It re-checks when the page changes, when the tab is focused again and
 * shortly after anything is saved, so steps tick without a reload.
 *
 * `teamKey` changes when the person switches team, which loads that team's list.
 */
export function useOnboarding(userId: string | undefined, teamKey: string | undefined) {
  const location = useLocation();
  const [state, setState] = useState<OnboardingState | null>(null);
  const requestRef = useRef(0);
  const mountedRef = useRef(true);
  // Teams we have already loaded once this visit: a list that is already complete the first
  // time we see it (e.g. someone joined a team that finished long ago) is closed quietly,
  // whereas one that completes while they watch shows "You're all set".
  const seenRef = useRef(new Set<string>());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!userId) {
      setState(null);
      return;
    }
    const requestId = ++requestRef.current;
    try {
      invalidateApiCache("/onboarding");
      const next = await onboardingApi.get();
      if (!mountedRef.current || requestId !== requestRef.current) return;
      if (!next || !Array.isArray(next.steps)) {
        setState(null);
        return;
      }
      const key = `${userId}:${teamKey ?? ""}`;
      const firstLoad = !seenRef.current.has(key);
      seenRef.current.add(key);
      if (firstLoad && next.allDone && !next.dismissed) {
        setState({ ...next, dismissed: true });
        void onboardingApi.dismiss().catch(() => undefined);
        return;
      }
      setState(next);
    } catch {
      // The list is a nicety: if it can't load, show nothing rather than an error on every page.
      if (mountedRef.current && requestId === requestRef.current) setState(null);
    }
  }, [userId, teamKey]);

  useEffect(() => {
    void refresh();
  }, [refresh, teamKey, location.pathname]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 400);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") soon();
    };
    window.addEventListener("data-changed", soon);
    window.addEventListener("active-team-changed", soon);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("data-changed", soon);
      window.removeEventListener("active-team-changed", soon);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const dismiss = useCallback(async () => {
    // Hide it straight away; the server remembers it.
    setState((prev) => (prev ? { ...prev, dismissed: true } : prev));
    try {
      await onboardingApi.dismiss();
    } catch {
      void refresh();
    }
  }, [refresh]);

  /** The wizard was skipped or finished: don't offer it again. */
  const closeWizard = useCallback(async () => {
    setState((prev) => (prev ? { ...prev, showWizard: false } : prev));
    try {
      await onboardingApi.wizardDone();
    } catch {
      // Not remembered this time; it will be offered again next visit.
    }
    void refresh();
  }, [refresh]);

  return { state, refresh, dismiss, closeWizard };
}
