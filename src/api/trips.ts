import { apiFetch, apiJson } from "./client";

export type Trip = {
  tripId: string;
  name: string;
  createdAt?: string;
  /** The trip owner's user sub (the Trips table partition key). */
  userSub?: string;
};

export function getTrips() {
  return apiJson<{ trips: Trip[] }>("/trips");
}

export function createTrip(name: string) {
  return apiJson<{ trip: Trip }>("/trips", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function deleteTrip(tripId: string) {
  return apiJson<{ message: string; deletedExpenses: number }>(
    `/trips/${encodeURIComponent(tripId)}`,
    { method: "DELETE" }
  );
}

export async function exportTripCsv(tripId: string, tripName: string) {
  const res = await apiFetch(`/trips/${encodeURIComponent(tripId)}/export`);
  const href = URL.createObjectURL(await res.blob());

  // Keep the download name to characters every OS accepts.
  const safeName = tripName.replace(/[\\/:*?"<>|]+/g, "-").trim() || "trip";

  const a = document.createElement("a");
  a.href = href;
  a.download = `${safeName}-expenses.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();

  URL.revokeObjectURL(href);
}
