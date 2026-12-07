import { apiJson } from "./client";
import type { Share } from "../utils/receiptSplit";
import type { SavedReceiptItem } from "./splits";

export type Expense = {
  expenseId: string;
  tripId: string;
  createdAt?: string;
  date: string;
  description: string;
  whoPaid: string;
  category: string;
  costCents: number;
  /** Itemized split from a scanned receipt; overrides the trip's split rules. */
  shares?: Share[];
  receiptItems?: SavedReceiptItem[];
};

export type ExpenseInput = {
  date: string;
  description: string;
  whoPaid: string;
  category: string;
  cost: number;
  /** Must add up to `cost`. Omit on edit to drop an existing itemized split. */
  shares?: Share[];
  receiptItems?: SavedReceiptItem[];
};

export function getExpenses(tripId: string) {
  return apiJson<{ expenses: Expense[] }>(`/expenses?tripId=${encodeURIComponent(tripId)}`);
}

export function postExpense(input: ExpenseInput & { tripId: string }) {
  return apiJson<{ message: string; expense: Expense }>("/expenses", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

// tripId lets the API resolve expenses recorded by another member of the trip.
export function updateExpense(expenseId: string, tripId: string, input: ExpenseInput) {
  return apiJson<{ message: string; expense: Expense }>(
    `/expenses/${encodeURIComponent(expenseId)}?tripId=${encodeURIComponent(tripId)}`,
    { method: "PUT", body: JSON.stringify(input) }
  );
}

export function deleteExpense(expenseId: string, tripId: string) {
  return apiJson<{ message: string }>(
    `/expenses/${encodeURIComponent(expenseId)}?tripId=${encodeURIComponent(tripId)}`,
    { method: "DELETE" }
  );
}
