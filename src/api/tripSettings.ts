import { apiFetch } from "./client";

// ── Trip Settings ─────────────────────────────────────────────────────────────

export type PersonSplit = {
  name: string;
  percentage: number; // 0-100
};

export type SplitRule = {
  people: PersonSplit[];
};

export type CategorySplitOverride = {
  category: string;
  people: PersonSplit[];
};

export type SplitRules = {
  defaultSplit: PersonSplit[];
  categoryOverrides: CategorySplitOverride[];
};

export type TripSettings = {
  tripId: string;
  /** The signed-in user's relationship to this trip. Absent in cached data from older API versions. */
  role?: "owner" | "member";
  categories: string[];
  totalBudgetCents: number | null;
  categoryBudgets: { category: string; limitCents: number }[];
  members: { userId: string; email: string; firstName?: string | null; role: "owner" | "member" }[];
  people: string[];
  splitRules: SplitRules;
};

export async function getTripSettings(tripId: string): Promise<TripSettings> {
  const res = await apiFetch(`/trips/${encodeURIComponent(tripId)}/settings`);
  return (await res.json()) as TripSettings;
}

export async function updateTripSettings(
  tripId: string,
  settings: Partial<Pick<TripSettings, "categories" | "totalBudgetCents" | "categoryBudgets" | "people" | "splitRules">>
): Promise<void> {
  await apiFetch(`/trips/${encodeURIComponent(tripId)}/settings`, {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

export async function renameTripApi(tripId: string, name: string): Promise<void> {
  await apiFetch(`/trips/${encodeURIComponent(tripId)}`, {
    method: "PUT",
    body: JSON.stringify({ name }),
  });
}

// ── Members ───────────────────────────────────────────────────────────────────

export async function inviteTripMember(
  tripId: string,
  email: string
): Promise<{ userId: string; email: string; firstName?: string | null; role: string }> {
  const res = await apiFetch(`/trips/${encodeURIComponent(tripId)}/members`, {
    method: "POST",
    body: JSON.stringify({ email }),
  });
  const data = await res.json() as { member: { userId: string; email: string; firstName?: string | null; role: string } };
  return data.member;
}

export async function removeTripMember(tripId: string, userId: string): Promise<void> {
  await apiFetch(`/trips/${encodeURIComponent(tripId)}/members/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}

// ── Payments (Settle Up) ──────────────────────────────────────────────────────

export type Payment = {
  paymentId: string;
  tripId: string;
  fromUser: string;   // display name / username
  toUser: string;
  amountCents: number;
  note?: string | null;
  createdAt: string;
};

export async function getPayments(tripId: string): Promise<{ payments: Payment[] }> {
  const res = await apiFetch(`/trips/${encodeURIComponent(tripId)}/payments`);
  return (await res.json()) as { payments: Payment[] };
}

export async function recordPayment(
  tripId: string,
  input: { fromUser: string; toUser: string; amountCents: number; note?: string }
): Promise<{ payment: Payment }> {
  const res = await apiFetch(`/trips/${encodeURIComponent(tripId)}/payments`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return (await res.json()) as { payment: Payment };
}

export async function deletePayment(tripId: string, paymentId: string): Promise<void> {
  await apiFetch(
    `/trips/${encodeURIComponent(tripId)}/payments/${encodeURIComponent(paymentId)}`,
    { method: "DELETE" }
  );
}