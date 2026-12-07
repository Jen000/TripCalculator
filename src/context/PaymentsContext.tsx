import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { getPayments as apiGetPayments, type Payment } from "../api/tripSettings";

type CacheEntry = {
  payments: Payment[];
  fetchedAt: number;
};

type PaymentsContextValue = {
  getPayments: (tripId: string) => Payment[] | null;
  isLoading: (tripId: string) => boolean;
  /** Fetches the trip's payments unless a fresh copy is cached. Rejects on failure. */
  loadPayments: (tripId: string, opts?: { force?: boolean }) => Promise<void>;
  addPaymentLocal: (payment: Payment) => void;
  removePaymentLocal: (tripId: string, paymentId: string) => void;
};

const PaymentsContext = createContext<PaymentsContextValue | null>(null);

const STALE_AFTER_MS = 30_000;

export function PaymentsProvider({ children }: { children: ReactNode }) {
  const [cache, setCache] = useState<Record<string, CacheEntry>>({});
  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({});
  const inflight = useRef<Record<string, Promise<void> | undefined>>({});
  // See ExpensesContext: keeps loadPayments referentially stable.
  const fetchedAt = useRef<Record<string, number>>({});

  const getPayments = useCallback(
    (tripId: string): Payment[] | null => cache[tripId]?.payments ?? null,
    [cache]
  );

  const isLoading = useCallback(
    (tripId: string): boolean => !!loadingMap[tripId],
    [loadingMap]
  );

  const loadPayments = useCallback(
    (tripId: string, opts?: { force?: boolean }): Promise<void> => {
      const last = fetchedAt.current[tripId];
      const fresh = last !== undefined && Date.now() - last < STALE_AFTER_MS;
      if (fresh && !opts?.force) return Promise.resolve();

      const pending = inflight.current[tripId];
      if (pending) return pending;

      setLoadingMap((m) => ({ ...m, [tripId]: true }));
      const p = (async () => {
        try {
          const data = await apiGetPayments(tripId);
          const now = Date.now();
          fetchedAt.current[tripId] = now;
          setCache((prev) => ({
            ...prev,
            [tripId]: { payments: data.payments ?? [], fetchedAt: now },
          }));
        } finally {
          setLoadingMap((m) => ({ ...m, [tripId]: false }));
          delete inflight.current[tripId];
        }
      })();
      inflight.current[tripId] = p;
      return p;
    },
    []
  );

  const mutate = useCallback(
    (tripId: string, fn: (payments: Payment[]) => Payment[]) => {
      setCache((prev) => {
        const cur = prev[tripId];
        if (!cur) return prev;
        return { ...prev, [tripId]: { ...cur, payments: fn(cur.payments) } };
      });
    },
    []
  );

  const addPaymentLocal = useCallback(
    (payment: Payment) => mutate(payment.tripId, (list) => [...list, payment]),
    [mutate]
  );

  const removePaymentLocal = useCallback(
    (tripId: string, paymentId: string) =>
      mutate(tripId, (list) => list.filter((p) => p.paymentId !== paymentId)),
    [mutate]
  );

  const value = useMemo(
    () => ({ getPayments, isLoading, loadPayments, addPaymentLocal, removePaymentLocal }),
    [getPayments, isLoading, loadPayments, addPaymentLocal, removePaymentLocal]
  );

  return <PaymentsContext.Provider value={value}>{children}</PaymentsContext.Provider>;
}

export function usePayments() {
  const ctx = useContext(PaymentsContext);
  if (!ctx) throw new Error("usePayments must be used within PaymentsProvider");
  return ctx;
}
