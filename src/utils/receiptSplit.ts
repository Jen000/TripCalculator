// Pure helpers for splitting a receipt by item. No React, no browser APIs —
// tested directly with node (see tests/receiptSplit.test.mjs).

export type Share = { name: string; cents: number };

export type ReceiptLine = {
  description: string;
  priceCents: number;
  /** Names of the people sharing this line. Empty = not assigned yet. */
  assignees: string[];
};

export type PersonBreakdown = {
  name: string;
  /** Their part of the items. */
  itemsCents: number;
  /** Their part of tax + tip, proportional to itemsCents. */
  extrasCents: number;
  cents: number;
};

export type SplitResult = {
  people: PersonBreakdown[];
  shares: Share[];
  itemsCents: number;
  /** Items with no (valid) assignee. Must be 0 before saving. */
  unassignedCents: number;
  totalCents: number;
};

/**
 * Splits `total` cents in proportion to `weights` so the parts always add up
 * to exactly `total` (largest-remainder method). With no positive weight the
 * total is split evenly.
 */
export function allocate(total: number, weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const positive = weights.map((w) => (w > 0 ? w : 0));
  const sum = positive.reduce((a, w) => a + w, 0);
  const effective = sum > 0 ? positive : weights.map(() => 1);
  const weightSum = sum > 0 ? sum : n;

  const raw = effective.map((w) => (total * w) / weightSum);
  const parts = raw.map(Math.floor);
  let remainder = total - parts.reduce((a, p) => a + p, 0);

  // Hand out leftover cents to the largest fractional parts; ties go to the
  // earlier person so results are stable.
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; remainder > 0; k = (k + 1) % n, remainder--) parts[order[k].i] += 1;
  return parts;
}

export function computeSplit(input: {
  lines: ReceiptLine[];
  taxCents: number;
  tipCents: number;
  people: string[];
}): SplitResult {
  const { lines, people } = input;
  const extras = Math.max(0, input.taxCents) + Math.max(0, input.tipCents);
  const index = new Map(people.map((name, i) => [name, i]));
  const itemsByPerson = people.map(() => 0);

  let itemsCents = 0;
  let unassignedCents = 0;
  for (const line of lines) {
    itemsCents += line.priceCents;
    const who = [...new Set(line.assignees)].filter((n) => index.has(n));
    if (who.length === 0) {
      unassignedCents += line.priceCents;
      continue;
    }
    allocate(line.priceCents, who.map(() => 1)).forEach((cents, k) => {
      itemsByPerson[index.get(who[k])!] += cents;
    });
  }

  // Tax and tip follow what each person ordered. If nobody has items yet,
  // split them evenly.
  const extrasByPerson = people.length ? allocate(extras, itemsByPerson) : [];

  const breakdown = people.map((name, i) => ({
    name,
    itemsCents: itemsByPerson[i],
    extrasCents: extrasByPerson[i] ?? 0,
    cents: itemsByPerson[i] + (extrasByPerson[i] ?? 0),
  }));

  return {
    people: breakdown,
    shares: breakdown.map(({ name, cents }) => ({ name, cents })),
    itemsCents,
    unassignedCents,
    totalCents: itemsCents + extras,
  };
}

/** "12.5" / "$1,012.50" / "-3" -> cents, or null if it isn't an amount. */
export function parseDollars(text: string): number | null {
  const s = text.replace(/[$,\s]/g, "");
  if (!/^-?\d*(\.\d{0,2})?$/.test(s) || s === "" || s === "-" || s === "." || s === "-.") return null;
  return Math.round(Number(s) * 100);
}

export function formatCents(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** Plain-text summary for pasting into a group chat. */
export function splitSummaryText(title: string, paidBy: string, shares: Share[]): string {
  const total = shares.reduce((a, s) => a + s.cents, 0);
  const lines = shares
    .filter((s) => s.name !== paidBy && s.cents !== 0)
    .map((s) => `• ${s.name} owes ${paidBy} ${formatCents(s.cents)}`);
  return [`${title} — ${formatCents(total)} (paid by ${paidBy})`, ...lines].join("\n");
}
