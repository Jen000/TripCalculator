import { apiJson } from "./client";
import type { Share } from "../utils/receiptSplit";

export type ScannedReceipt = {
  merchant: string | null;
  date: string | null;
  items: { description: string; priceCents: number }[];
  subtotalCents: number | null;
  taxCents: number | null;
  tipCents: number | null;
  totalCents: number | null;
};

export type SavedReceiptItem = {
  description: string;
  priceCents: number;
  assignees: string[];
};

/** A one-off split that isn't part of a trip. Private to its creator. */
export type Split = {
  splitId: string;
  title: string;
  date: string;
  paidBy: string;
  taxCents: number;
  tipCents: number;
  totalCents: number;
  receiptItems: SavedReceiptItem[];
  shares: Share[];
  /** People who have paid `paidBy` back. */
  settled: string[];
  createdAt?: string;
};

export type SplitInput = Omit<Split, "splitId" | "totalCents" | "createdAt">;

/** Reads a receipt photo. `imageBase64` is a JPEG or PNG, without a data: prefix. */
export async function scanReceipt(imageBase64: string): Promise<ScannedReceipt> {
  const data = await apiJson<{ receipt: ScannedReceipt }>("/receipts/scan", {
    method: "POST",
    body: JSON.stringify({ image: imageBase64 }),
  });
  return data.receipt;
}

export async function getSplits(): Promise<Split[]> {
  const data = await apiJson<{ splits: Split[] }>("/splits");
  return data.splits ?? [];
}

export async function createSplit(input: SplitInput): Promise<Split> {
  const data = await apiJson<{ split: Split }>("/splits", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return data.split;
}

export async function updateSplit(splitId: string, input: SplitInput): Promise<Split> {
  const data = await apiJson<{ split: Split }>(`/splits/${encodeURIComponent(splitId)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
  return data.split;
}

export async function deleteSplit(splitId: string): Promise<void> {
  await apiJson(`/splits/${encodeURIComponent(splitId)}`, { method: "DELETE" });
}

/** The editable fields of a saved split, for sending back after a change. */
export function toSplitInput(split: Split): SplitInput {
  const { title, date, paidBy, taxCents, tipCents, receiptItems, shares, settled } = split;
  return { title, date, paidBy, taxCents, tipCents, receiptItems, shares, settled };
}
