import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { getTripSettings, updateTripSettings, type TripSettings } from "../api/tripSettings";
import { DEFAULT_CATEGORIES } from "../utils/tripDefaults";

type SettingsPatch = Partial<
  Pick<TripSettings, "categories" | "totalBudgetCents" | "categoryBudgets" | "people" | "splitRules">
>;

type SettingsMap = Record<string, TripSettings>;

type TripSettingsContextValue = {
  getSettings: (tripId: string) => TripSettings | null;
  loadSettings: (tripId: string) => Promise<void>;
  /** Saves optimistically; on failure the previous values are restored and the error is rethrown. */
  saveSettings: (tripId: string, patch: SettingsPatch) => Promise<void>;
  loadingSettings: boolean;
};

const TripSettingsContext = createContext<TripSettingsContextValue | null>(null);

const STORAGE_KEY = "tripSettingsCache";

function loadCache(): SettingsMap {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}"); }
  catch { return {}; }
}

function saveCache(map: SettingsMap) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(map)); } catch { /* ignore */ }
}

function makeFallback(tripId: string): TripSettings {
  return {
    tripId,
    categories: DEFAULT_CATEGORIES,
    totalBudgetCents: null,
    categoryBudgets: [],
    members: [],
    people: [],
    splitRules: { defaultSplit: [], categoryOverrides: [] },
  };
}

export function TripSettingsProvider({ children }: { children: ReactNode }) {
  const [settingsMap, setSettingsMap] = useState<SettingsMap>(loadCache);
  const [loadingSettings, setLoadingSettings] = useState(false);

  const getSettings = useCallback(
    (tripId: string): TripSettings | null => settingsMap[tripId] ?? null,
    [settingsMap]
  );

  const loadSettings = useCallback(async (tripId: string) => {
    setLoadingSettings(true);
    try {
      const s = await getTripSettings(tripId);
      setSettingsMap((prev) => {
        const next = { ...prev, [tripId]: s };
        saveCache(next);
        return next;
      });
    } catch {
      setSettingsMap((prev) => {
        if (prev[tripId]) return prev;
        const fallback = makeFallback(tripId);
        const next = { ...prev, [tripId]: fallback };
        saveCache(next);
        return next;
      });
    } finally {
      setLoadingSettings(false);
    }
  }, []);

  const saveSettings = useCallback(async (tripId: string, patch: SettingsPatch) => {
    // Optimistic update, remembering what each patched field held before.
    let previous: SettingsPatch = {};
    setSettingsMap((prev) => {
      const existing = prev[tripId] ?? makeFallback(tripId);
      previous = Object.fromEntries(
        Object.keys(patch).map((k) => [k, existing[k as keyof SettingsPatch]])
      ) as SettingsPatch;
      const next = { ...prev, [tripId]: { ...existing, ...patch } };
      saveCache(next);
      return next;
    });

    try {
      await updateTripSettings(tripId, patch);
    } catch (err) {
      // Roll back so the UI never shows settings the server doesn't have.
      setSettingsMap((prev) => {
        const existing = prev[tripId];
        if (!existing) return prev;
        const next = { ...prev, [tripId]: { ...existing, ...previous } };
        saveCache(next);
        return next;
      });
      throw err;
    }
  }, []);

  const value = useMemo(
    () => ({ getSettings, loadSettings, saveSettings, loadingSettings }),
    [getSettings, loadSettings, saveSettings, loadingSettings]
  );

  return <TripSettingsContext.Provider value={value}>{children}</TripSettingsContext.Provider>;
}

export function useTripSettings() {
  const ctx = useContext(TripSettingsContext);
  if (!ctx) throw new Error("useTripSettings must be used within TripSettingsProvider");
  return ctx;
}
