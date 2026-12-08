import { test } from "node:test";
import assert from "node:assert/strict";
import {
  allocate,
  computeSplit,
  parseDollars,
  splitSummaryText,
} from "../src/utils/receiptSplit.ts";

const sum = (a) => a.reduce((x, y) => x + y, 0);

test("allocate always adds up exactly", () => {
  assert.deepEqual(allocate(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(allocate(1000, [2, 1, 1]), [500, 250, 250]);
  assert.deepEqual(allocate(5, [0, 0]), [3, 2]);
  assert.deepEqual(allocate(-5, [1, 1]), [-2, -3]);
  for (let total = 0; total < 500; total += 7) {
    const weights = [3, 0, 7, 11];
    assert.equal(sum(allocate(total, weights)), total);
  }
});

test("items go to their assignees; shared items split evenly", () => {
  const r = computeSplit({
    people: ["Jenna", "Sam", "Alex"],
    taxCents: 0,
    tipCents: 0,
    lines: [
      { description: "Burger", priceCents: 1400, assignees: ["Jenna"] },
      { description: "Nachos", priceCents: 1000, assignees: ["Jenna", "Sam", "Alex"] },
    ],
  });
  assert.deepEqual(r.shares, [
    { name: "Jenna", cents: 1734 },
    { name: "Sam", cents: 333 },
    { name: "Alex", cents: 333 },
  ]);
  assert.equal(r.totalCents, 2400);
  assert.equal(r.unassignedCents, 0);
});

test("tax and tip are split in proportion to what each person ordered", () => {
  const r = computeSplit({
    people: ["Jenna", "Sam"],
    taxCents: 300,
    tipCents: 600,
    lines: [
      { description: "Steak", priceCents: 3000, assignees: ["Jenna"] },
      { description: "Salad", priceCents: 1500, assignees: ["Sam"] },
    ],
  });
  assert.deepEqual(r.people, [
    { name: "Jenna", itemsCents: 3000, extrasCents: 600, cents: 3600 },
    { name: "Sam", itemsCents: 1500, extrasCents: 300, cents: 1800 },
  ]);
  assert.equal(sum(r.shares.map((s) => s.cents)), r.totalCents);
});

test("unassigned lines and unknown names are reported, not silently dropped", () => {
  const r = computeSplit({
    people: ["Jenna", "Sam"],
    taxCents: 100,
    tipCents: 0,
    lines: [
      { description: "Pie", priceCents: 800, assignees: [] },
      { description: "Wine", priceCents: 1200, assignees: ["Removed person"] },
      { description: "Soup", priceCents: 500, assignees: ["Sam"] },
    ],
  });
  assert.equal(r.unassignedCents, 2000);
  assert.equal(r.totalCents, 2600);
  assert.deepEqual(r.shares, [{ name: "Jenna", cents: 0 }, { name: "Sam", cents: 600 }]);
});

test("discount lines reduce the share of whoever they're assigned to", () => {
  const r = computeSplit({
    people: ["Jenna", "Sam"],
    taxCents: 0,
    tipCents: 0,
    lines: [
      { description: "Pizza", priceCents: 2000, assignees: ["Jenna", "Sam"] },
      { description: "Coupon", priceCents: -500, assignees: ["Sam"] },
    ],
  });
  assert.deepEqual(r.shares, [{ name: "Jenna", cents: 1000 }, { name: "Sam", cents: 500 }]);
});

test("parseDollars accepts what people type and rejects the rest", () => {
  assert.equal(parseDollars("12.5"), 1250);
  assert.equal(parseDollars("$1,012.50"), 101250);
  assert.equal(parseDollars("-3"), -300);
  assert.equal(parseDollars(".99"), 99);
  assert.equal(parseDollars(""), null);
  assert.equal(parseDollars("12.345"), null);
  assert.equal(parseDollars("abc"), null);
});

test("summary text lists who owes the payer", () => {
  assert.equal(
    splitSummaryText("Joe's Diner", "Jenna", [
      { name: "Jenna", cents: 1734 },
      { name: "Sam", cents: 333 },
      { name: "Alex", cents: 0 },
    ]),
    "Joe's Diner — $20.67 (paid by Jenna)\n• Sam owes Jenna $3.33"
  );
});
