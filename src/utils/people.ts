import type { TripSettings } from "../api/tripSettings";

/**
 * The names to offer wherever a person is picked (Who Paid, Settle Up).
 *
 * Starts from the trip's explicit people list, swaps any entry that is really
 * an invited member's email prefix for that member's current first name, then
 * appends members who aren't represented yet.
 */
export function resolveTripPeople(
  settings: Pick<TripSettings, "people" | "members"> | null | undefined
): string[] {
  const explicit = settings?.people ?? [];
  const members = settings?.members ?? [];

  // Only remap when the member has a confirmed firstName. Falling back to the
  // email prefix here would turn a correctly stored "Sam" into "sam".
  const nameByEmailPrefix = new Map(
    members
      .filter((m) => m.email && m.firstName)
      .map((m) => [m.email.split("@")[0].toLowerCase(), m.firstName as string])
  );

  const seen = new Set<string>();
  const result: string[] = [];
  const add = (name: string) => {
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return;
    seen.add(key);
    result.push(name);
  };

  for (const name of explicit) add(nameByEmailPrefix.get(name.toLowerCase()) ?? name);
  for (const m of members) add(m.firstName ?? m.email?.split("@")[0] ?? "");
  return result;
}
