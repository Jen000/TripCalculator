import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createTrip, getTrips, type Trip } from "../api/trips";
import { track } from "../analytics";

type TripContextValue = {
  trips: Trip[];
  activeTripId: string | null;
  setActiveTripId: (id: string | null) => void;

  loadingTrips: boolean;
  refreshTrips: () => Promise<void>;

  addTrip: (name: string) => Promise<Trip>;

  // Optional helper (nice for after delete)
  removeTripLocal: (tripId: string) => void;
};

const TripContext = createContext<TripContextValue | null>(null);

const STORAGE_KEY = "activeTripId";
const TRIPS_CACHE_KEY = "tripsListCache";
const TRIPS_CACHE_TTL_MS = 60_000;

type TripsCache = { trips: Trip[]; fetchedAt: number };

function loadTripsCache(): TripsCache | null {
  try {
    const raw = localStorage.getItem(TRIPS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.trips) || typeof parsed.fetchedAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveTripsCache(trips: Trip[]) {
  try {
    localStorage.setItem(TRIPS_CACHE_KEY, JSON.stringify({ trips, fetchedAt: Date.now() }));
  } catch {
    /* ignore */
  }
}

// Keep the selection if it still exists, otherwise fall back to the first trip.
function pickActiveTrip(list: Trip[], current: string | null): string | null {
  if (current && list.some((t) => t.tripId === current)) return current;
  return list[0]?.tripId ?? null;
}

function persistActiveTrip(id: string | null) {
  if (id) localStorage.setItem(STORAGE_KEY, id);
  else localStorage.removeItem(STORAGE_KEY);
}

export function TripProvider({ children }: { children: ReactNode }) {
  // Read once on mount, not on every render.
  const [initialCache] = useState(loadTripsCache);
  const [cacheIsFresh] = useState(
    () => !!initialCache && Date.now() - initialCache.fetchedAt < TRIPS_CACHE_TTL_MS
  );

  const [trips, setTrips] = useState<Trip[]>(initialCache?.trips ?? []);
  const [activeTripId, setActiveTripIdState] = useState<string | null>(() => {
    const saved = localStorage.getItem(STORAGE_KEY) || null;
    // With a cached list we can validate the saved selection immediately.
    return initialCache ? pickActiveTrip(initialCache.trips, saved) : saved;
  });
  // Only show the boot loading state if we don't have any cached trips to render.
  const [loadingTrips, setLoadingTrips] = useState(!initialCache);
  const hasLoadedOnce = useRef(!!initialCache);

  useEffect(() => { persistActiveTrip(activeTripId); }, [activeTripId]);

  const setActiveTripId = useCallback((id: string | null) => setActiveTripIdState(id), []);

  const refreshTrips = useCallback(async () => {
    // With nothing rendered yet, show the loading state. Otherwise revalidate
    // quietly in the background — the current list stays on screen.
    if (!hasLoadedOnce.current) setLoadingTrips(true);
    try {
      const data = await getTrips();
      const list = data.trips ?? [];
      hasLoadedOnce.current = true;
      setTrips(list);
      saveTripsCache(list);
      setActiveTripIdState((current) => pickActiveTrip(list, current));
    } catch (err) {
      // Don't wipe currently-rendered trips on a transient network/server error.
      console.error("Failed to load trips:", err);
    } finally {
      setLoadingTrips(false);
    }
  }, []);

  const addTrip = useCallback(async (name: string) => {
    const data = await createTrip(name);
    const newTrip = data.trip;
    track("trip_created", { tripId: newTrip.tripId });

    // Show and select it immediately, then reconcile with the server.
    setTrips((prev) => [newTrip, ...prev]);
    setActiveTripIdState(newTrip.tripId);
    await refreshTrips();

    return newTrip;
  }, [refreshTrips]);

  const removeTripLocal = useCallback((tripId: string) => {
    setTrips((prev) => {
      const next = prev.filter((t) => t.tripId !== tripId);
      saveTripsCache(next);
      return next;
    });
    setActiveTripIdState((current) => (current === tripId ? null : current));
  }, []);

  useEffect(() => {
    // Skip the network call entirely if the cached trips list is still fresh.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount; state updates follow the request
    if (!cacheIsFresh) refreshTrips();
  }, [cacheIsFresh, refreshTrips]);

  const value = useMemo(
    () => ({
      trips,
      activeTripId,
      setActiveTripId,
      loadingTrips,
      refreshTrips,
      addTrip,
      removeTripLocal,
    }),
    [trips, activeTripId, setActiveTripId, loadingTrips, refreshTrips, addTrip, removeTripLocal]
  );

  return <TripContext.Provider value={value}>{children}</TripContext.Provider>;
}

export function useTrip() {
  const ctx = useContext(TripContext);
  if (!ctx) throw new Error("useTrip must be used within TripProvider");
  return ctx;
}
