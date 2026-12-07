import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { getExpenses as apiGetExpenses, type Expense } from "../api/expenses";

type CacheEntry = {
  expenses: Expense[];
  fetchedAt: number;
};

type ExpensesContextValue = {
  getExpenses: (tripId: string) => Expense[] | null;
  isLoading: (tripId: string) => boolean;
  /** Fetches the trip's expenses unless a fresh copy is cached. Rejects on failure. */
  loadExpenses: (tripId: string, opts?: { force?: boolean }) => Promise<void>;
  addExpenseLocal: (expense: Expense) => void;
  updateExpenseLocal: (expense: Expense) => void;
  removeExpenseLocal: (tripId: string, expenseId: string) => void;
};

const ExpensesContext = createContext<ExpensesContextValue | null>(null);

const STALE_AFTER_MS = 30_000;

export function ExpensesProvider({ children }: { children: ReactNode }) {
  const [cache, setCache] = useState<Record<string, CacheEntry>>({});
  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({});
  const inflight = useRef<Record<string, Promise<void> | undefined>>({});
  // Freshness is tracked in a ref so loadExpenses keeps a stable identity and
  // can safely be listed in effect dependency arrays.
  const fetchedAt = useRef<Record<string, number>>({});

  const getExpenses = useCallback(
    (tripId: string): Expense[] | null => cache[tripId]?.expenses ?? null,
    [cache]
  );

  const isLoading = useCallback(
    (tripId: string): boolean => !!loadingMap[tripId],
    [loadingMap]
  );

  const loadExpenses = useCallback(
    (tripId: string, opts?: { force?: boolean }): Promise<void> => {
      const last = fetchedAt.current[tripId];
      const fresh = last !== undefined && Date.now() - last < STALE_AFTER_MS;
      if (fresh && !opts?.force) return Promise.resolve();

      const pending = inflight.current[tripId];
      if (pending) return pending;

      setLoadingMap((m) => ({ ...m, [tripId]: true }));
      const p = (async () => {
        try {
          const data = await apiGetExpenses(tripId);
          const now = Date.now();
          fetchedAt.current[tripId] = now;
          setCache((prev) => ({
            ...prev,
            [tripId]: { expenses: data.expenses ?? [], fetchedAt: now },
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
    (tripId: string, fn: (expenses: Expense[]) => Expense[]) => {
      setCache((prev) => {
        const cur = prev[tripId];
        if (!cur) return prev;
        return { ...prev, [tripId]: { ...cur, expenses: fn(cur.expenses) } };
      });
    },
    []
  );

  const addExpenseLocal = useCallback(
    (expense: Expense) => mutate(expense.tripId, (list) => [expense, ...list]),
    [mutate]
  );

  const updateExpenseLocal = useCallback(
    (expense: Expense) =>
      mutate(expense.tripId, (list) =>
        list.map((e) => (e.expenseId === expense.expenseId ? expense : e))
      ),
    [mutate]
  );

  const removeExpenseLocal = useCallback(
    (tripId: string, expenseId: string) =>
      mutate(tripId, (list) => list.filter((e) => e.expenseId !== expenseId)),
    [mutate]
  );

  const value = useMemo(
    () => ({
      getExpenses,
      isLoading,
      loadExpenses,
      addExpenseLocal,
      updateExpenseLocal,
      removeExpenseLocal,
    }),
    [getExpenses, isLoading, loadExpenses, addExpenseLocal, updateExpenseLocal, removeExpenseLocal]
  );

  return <ExpensesContext.Provider value={value}>{children}</ExpensesContext.Provider>;
}

export function useExpenses() {
  const ctx = useContext(ExpensesContext);
  if (!ctx) throw new Error("useExpenses must be used within ExpensesProvider");
  return ctx;
}
