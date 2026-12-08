import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mockClient } from "aws-sdk-client-mock";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { AnalyzeExpenseCommand, TextractClient } from "@aws-sdk/client-textract";
import { flatten } from "./flatten.mjs";

Object.assign(process.env, {
  AWS_REGION: "us-east-1",
  AWS_ACCESS_KEY_ID: "test",
  AWS_SECRET_ACCESS_KEY: "test",
  TRIPS_TABLE: "trips",
  TRIP_SETTINGS_TABLE: "TripSettings",
  EXPENSES_TABLE: "expenses",
  SPLITS_TABLE: "splits",
});

const flatDir = flatten();
const load = (file) => import(pathToFileURL(join(flatDir, file)).href);

const ddb = mockClient(DynamoDBDocumentClient);
const textract = mockClient(TextractClient);

const ME = "me-sub";
const TRIP = "trip-1";

function event(sub, { method, path, query, body } = {}) {
  return {
    requestContext: {
      authorizer: { jwt: { claims: sub ? { sub } : {} } },
      http: { method: method ?? "GET" },
    },
    pathParameters: path,
    queryStringParameters: query,
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}
const json = (res) => JSON.parse(res.body);

beforeEach(() => {
  ddb.reset();
  textract.reset();
  ddb.on(GetCommand, { TableName: "trips", Key: { userSub: ME, tripId: TRIP } })
    .resolves({ Item: { userSub: ME, tripId: TRIP } });
  ddb.on(GetCommand, { TableName: "TripSettings" }).resolves({ Item: { tripId: TRIP, members: [] } });
});

// ── Receipt parsing ─────────────────────────────────────────────────────────

const field = (type, text) => ({ Type: { Text: type }, ValueDetection: { Text: text } });
const line = (...fields) => ({ LineItemExpenseFields: fields });

const textractResponse = {
  ExpenseDocuments: [{
    SummaryFields: [
      field("VENDOR_NAME", "Joe's  Diner"),
      field("INVOICE_RECEIPT_DATE", "07/04/26"),
      field("SUBTOTAL", "$46.50"),
      field("TAX", "$3.84"),
      field("TOTAL", "$50.34"),
      field("TOTAL", "$60.00"),
    ],
    LineItemGroups: [{
      LineItems: [
        line(field("ITEM", "Burger"), field("PRICE", "$14.00")),
        line(field("ITEM", "Fries"), field("QUANTITY", "2"), field("UNIT_PRICE", "4.25")),
        line(field("ITEM", "Lobster roll"), field("PRICE", "1,024.00")),
        line(field("EXPENSE_ROW", "Coupon 3.50-"), field("PRICE", "3.50-")),
        line(field("ITEM", "Subtotal"), field("PRICE", "46.50")),
        line(field("ITEM", "No price here")),
      ],
    }],
  }],
};

test("parses Textract line items, totals, merchant and date", async () => {
  const { parseExpenseResponse } = await load("receiptParse.js");
  assert.deepEqual(parseExpenseResponse(textractResponse), {
    merchant: "Joe's Diner",
    date: "2026-07-04",
    items: [
      { description: "Burger", priceCents: 1400 },
      { description: "2 × Fries", priceCents: 850 },
      { description: "Lobster roll", priceCents: 102400 },
      { description: "Coupon", priceCents: -350 },
    ],
    subtotalCents: 4650,
    taxCents: 384,
    tipCents: null,
    totalCents: 5034,
  });
});

test("parses common receipt date formats and rejects impossible ones", async () => {
  const { parseReceiptDate } = await load("receiptParse.js");
  assert.equal(parseReceiptDate("2026-12-06 18:22"), "2026-12-06");
  assert.equal(parseReceiptDate("12/6/2026"), "2026-12-06");
  assert.equal(parseReceiptDate("Dec 6, 2026"), "2026-12-06");
  assert.equal(parseReceiptDate("6 December 2026"), "2026-12-06");
  assert.equal(parseReceiptDate("02/31/2026"), null);
  assert.equal(parseReceiptDate("table 12"), null);
});

test("parses money in the formats receipts use", async () => {
  const { parseMoneyCents } = await load("receiptParse.js");
  assert.equal(parseMoneyCents("$1,234.56"), 123456);
  assert.equal(parseMoneyCents("(2.00)"), -200);
  assert.equal(parseMoneyCents("-$2.00"), -200);
  assert.equal(parseMoneyCents("$ -2.00"), -200);
  assert.equal(parseMoneyCents("7"), 700);
  assert.equal(parseMoneyCents("12,50"), 1250);
  assert.equal(parseMoneyCents("n/a"), null);
});

// ── POST /receipts/scan ─────────────────────────────────────────────────────

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString("base64");

test("scan sends the image to Textract and returns the parsed receipt", async () => {
  textract.on(AnalyzeExpenseCommand).resolves(textractResponse);
  const { handler } = await load("scanReceipt.js");

  const res = await handler(event(ME, { method: "POST", body: { image: `data:image/jpeg;base64,${JPEG}` } }));
  assert.equal(res.statusCode, 200);
  assert.equal(json(res).receipt.totalCents, 5034);
  const sent = textract.commandCalls(AnalyzeExpenseCommand)[0].args[0].input.Document.Bytes;
  assert.equal(sent[0], 0xff);
});

test("scan rejects missing auth, non-images and unreadable photos", async () => {
  const { handler } = await load("scanReceipt.js");
  assert.equal((await handler(event(null, { method: "POST", body: { image: JPEG } }))).statusCode, 401);
  assert.equal((await handler(event(ME, { method: "POST", body: {} }))).statusCode, 400);
  const gif = Buffer.from("GIF89a....").toString("base64");
  assert.equal((await handler(event(ME, { method: "POST", body: { image: gif } }))).statusCode, 415);
  assert.equal(textract.commandCalls(AnalyzeExpenseCommand).length, 0);

  textract.on(AnalyzeExpenseCommand).rejects(Object.assign(new Error("bad"), { name: "UnsupportedDocumentException" }));
  const res = await handler(event(ME, { method: "POST", body: { image: JPEG } }));
  assert.equal(res.statusCode, 422);
  assert.match(json(res).message, /Couldn't read that image/);
});

// ── /splits ─────────────────────────────────────────────────────────────────

const validSplit = {
  title: "Joe's Diner",
  date: "2026-07-04",
  paidBy: "Jenna",
  taxCents: 300,
  tipCents: 700,
  receiptItems: [
    { description: "Burger", priceCents: 1400, assignees: ["Jenna"] },
    { description: "Nachos", priceCents: 1000, assignees: ["Jenna", "Sam"] },
  ],
  shares: [{ name: "Jenna", cents: 2400 }, { name: "Sam", cents: 1000 }],
  settled: ["Sam", "Nobody"],
};

test("creating a split stores it under the caller with a computed total", async () => {
  ddb.on(PutCommand).resolves({});
  const { handler } = await load("splits.js");
  const res = await handler(event(ME, { method: "POST", body: validSplit }));
  assert.equal(res.statusCode, 201);
  const item = ddb.commandCalls(PutCommand)[0].args[0].input.Item;
  assert.equal(item.userSub, ME);
  assert.equal(item.totalCents, 3400);
  assert.deepEqual(item.settled, ["Sam"]);
});

test("a split whose shares don't add up, or whose payer isn't in it, is rejected", async () => {
  const { handler } = await load("splits.js");
  const post = (body) => handler(event(ME, { method: "POST", body }));

  const bad = await post({ ...validSplit, shares: [{ name: "Jenna", cents: 2000 }, { name: "Sam", cents: 1000 }] });
  assert.equal(bad.statusCode, 400);
  assert.match(json(bad).message, /add up to 3000 cents but the total is 3400/);
  assert.equal((await post({ ...validSplit, paidBy: "Alex" })).statusCode, 400);
  assert.equal((await post({ ...validSplit, shares: [{ name: "Jenna", cents: 1700 }, { name: "jenna", cents: 1700 }] })).statusCode, 400);
  assert.equal(ddb.commandCalls(PutCommand).length, 0);
});

test("list returns only the caller's splits, newest first", async () => {
  ddb.on(QueryCommand).resolves({ Items: [
    { splitId: "a", date: "2026-01-01" }, { splitId: "b", date: "2026-03-01" },
  ] });
  const { handler } = await load("splits.js");
  const res = await handler(event(ME));
  assert.deepEqual(json(res).splits.map((s) => s.splitId), ["b", "a"]);
  assert.deepEqual(ddb.commandCalls(QueryCommand)[0].args[0].input.ExpressionAttributeValues, { ":u": ME });
});

test("updating or deleting someone else's split is a 404", async () => {
  ddb.on(GetCommand, { TableName: "splits" }).resolves({});
  ddb.on(DeleteCommand).rejects(Object.assign(new Error("x"), { name: "ConditionalCheckFailedException" }));
  const { handler } = await load("splits.js");

  const put = await handler(event(ME, { method: "PUT", path: { splitId: "theirs" }, body: validSplit }));
  assert.equal(put.statusCode, 404);
  assert.deepEqual(ddb.commandCalls(GetCommand).at(-1).args[0].input.Key, { userSub: ME, splitId: "theirs" });
  const del = await handler(event(ME, { method: "DELETE", path: { splitId: "theirs" } }));
  assert.equal(del.statusCode, 404);
  assert.equal(ddb.commandCalls(PutCommand).length, 0);
});

test("updating a split keeps its createdAt", async () => {
  ddb.on(GetCommand, { TableName: "splits" }).resolves({ Item: { splitId: "s1", createdAt: "2026-01-01T00:00:00Z" } });
  ddb.on(PutCommand).resolves({});
  const { handler } = await load("splits.js");
  const res = await handler(event(ME, { method: "PUT", path: { splitId: "s1" }, body: { ...validSplit, settled: [] } }));
  assert.equal(res.statusCode, 200);
  const item = ddb.commandCalls(PutCommand)[0].args[0].input.Item;
  assert.equal(item.createdAt, "2026-01-01T00:00:00Z");
  assert.deepEqual(item.settled, []);
});

// ── Itemized trip expenses ──────────────────────────────────────────────────

const itemizedExpense = {
  tripId: TRIP, date: "2026-07-04", description: "Joe's Diner", whoPaid: "Jenna", category: "Food",
  cost: 34, shares: validSplit.shares, receiptItems: validSplit.receiptItems,
};

test("an expense can carry an itemized split that must match its cost", async () => {
  ddb.on(PutCommand).resolves({});
  const { handler } = await load("postExpense.js");

  const bad = await handler(event(ME, { method: "POST", body: { ...itemizedExpense, cost: 35 } }));
  assert.equal(bad.statusCode, 400);

  const ok = await handler(event(ME, { method: "POST", body: itemizedExpense }));
  assert.equal(ok.statusCode, 201);
  const item = ddb.commandCalls(PutCommand)[0].args[0].input.Item;
  assert.deepEqual(item.shares, validSplit.shares);
  assert.equal(item.receiptItems.length, 2);
});

test("editing an expense without resending its split removes the split", async () => {
  ddb.on(GetCommand, { TableName: "expenses" }).resolves({ Item: { userSub: ME, expenseId: "e1", tripId: TRIP } });
  ddb.on(UpdateCommand).resolves({ Attributes: {} });
  const { handler } = await load("putExpense.js");
  const { shares: _s, receiptItems: _r, tripId: _t, ...plain } = itemizedExpense;

  await handler(event(ME, { method: "PUT", path: { expenseId: "e1" }, query: { tripId: TRIP }, body: { ...plain, cost: 40 } }));
  assert.match(ddb.commandCalls(UpdateCommand)[0].args[0].input.UpdateExpression, /REMOVE shares, receiptItems/);

  await handler(event(ME, { method: "PUT", path: { expenseId: "e1" }, query: { tripId: TRIP }, body: itemizedExpense }));
  const second = ddb.commandCalls(UpdateCommand)[1].args[0].input;
  assert.match(second.UpdateExpression, /shares = :shares/);
  assert.deepEqual(second.ExpressionAttributeValues[":shares"], validSplit.shares);
});
