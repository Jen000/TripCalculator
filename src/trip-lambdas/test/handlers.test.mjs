import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mockClient } from "aws-sdk-client-mock";
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { flatten } from "./flatten.mjs";

Object.assign(process.env, {
  AWS_REGION: "us-east-1",
  AWS_ACCESS_KEY_ID: "test",
  AWS_SECRET_ACCESS_KEY: "test",
  TRIPS_TABLE: "trips",
  TRIP_SETTINGS_TABLE: "TripSettings",
  TRIP_MEMBERSHIPS_TABLE: "TripMemberships",
  EXPENSES_TABLE: "expenses",
  PAYMENTS_TABLE: "payments",
  USERS_TABLE: "users",
  COGNITO_USER_POOL_ID: "pool",
});

const flatDir = flatten();
const load = async (file) => (await import(pathToFileURL(join(flatDir, file)).href));
const handlerOf = async (file) => (await load(file)).handler;

const ddb = mockClient(DynamoDBDocumentClient);
const cognito = mockClient(CognitoIdentityProviderClient);

const OWNER = "owner-sub";
const MEMBER = "member-sub";
const STRANGER = "stranger-sub";
const TRIP = "trip-1";

// Trip owned by OWNER with MEMBER invited.
function seedTrip() {
  ddb.on(GetCommand, { TableName: "trips" }).resolves({});
  ddb.on(GetCommand, { TableName: "trips", Key: { userSub: OWNER, tripId: TRIP } })
    .resolves({ Item: { userSub: OWNER, tripId: TRIP, name: "Utah" } });
  ddb.on(GetCommand, { TableName: "TripSettings" }).resolves({});
  ddb.on(GetCommand, { TableName: "TripSettings", Key: { tripId: TRIP } }).resolves({
    Item: {
      tripId: TRIP,
      people: ["Jenna", "sam"],
      members: [{ userId: MEMBER, email: "sam@example.com", role: "member" }],
    },
  });
}

function event(sub, { path, query, body } = {}) {
  return {
    requestContext: { authorizer: { jwt: { claims: sub ? { sub } : {} } } },
    pathParameters: path,
    queryStringParameters: query,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  };
}

const json = (res) => JSON.parse(res.body);
const conditionalFailure = () =>
  Object.assign(new Error("The conditional request failed"), {
    name: "ConditionalCheckFailedException",
  });

const validExpense = {
  tripId: TRIP, date: "2026-07-04", description: "Gas", whoPaid: "Jenna", category: "Gas", cost: 41.5,
};

beforeEach(() => {
  ddb.reset();
  cognito.reset();
  seedTrip();
});

// ── Authentication / authorization ──────────────────────────────────────────

test("requests without a JWT sub are rejected", async () => {
  const handler = await handlerOf("getExpenses.js");
  const res = await handler(event(null, { query: { tripId: TRIP } }));
  assert.equal(res.statusCode, 401);
});

test("a signed-in user who is not in the trip gets 403 from every trip endpoint", async () => {
  const calls = [
    ["getExpenses.js", { query: { tripId: TRIP } }],
    ["postExpense.js", { body: validExpense }],
    ["putExpense.js", { path: { expenseId: "e1" }, query: { tripId: TRIP }, body: validExpense }],
    ["deleteExpense.js", { path: { expenseId: "e1" }, query: { tripId: TRIP } }],
    ["getPayments.js", { path: { tripId: TRIP } }],
    ["postPayment.js", { path: { tripId: TRIP }, body: { fromUser: "a", toUser: "b", amountCents: 100 } }],
    ["deletePayment.js", { path: { tripId: TRIP, paymentId: "p1" } }],
    ["getTripSettings.js", { path: { tripId: TRIP } }],
    ["putTripSettings.js", { path: { tripId: TRIP }, body: { people: ["x"] } }],
    ["postTripMember.js", { path: { tripId: TRIP }, body: { email: "x@example.com" } }],
    ["deleteTripMember.js", { path: { tripId: TRIP, userId: MEMBER } }],
    ["exportTripCsv.js", { path: { tripId: TRIP } }],
  ];
  for (const [file, args] of calls) {
    const res = await (await handlerOf(file))(event(STRANGER, args));
    assert.equal(res.statusCode, 403, `${file} should return 403`);
  }
  // Nothing was read from the data tables or written anywhere.
  for (const Command of [QueryCommand, PutCommand, UpdateCommand, DeleteCommand, BatchWriteCommand]) {
    assert.equal(ddb.commandCalls(Command).length, 0, `${Command.name} must not be sent`);
  }
  assert.equal(cognito.commandCalls(ListUsersCommand).length, 0);
});

// ── Expenses ────────────────────────────────────────────────────────────────

test("getExpenses returns every page for a member, newest first", async () => {
  ddb.on(QueryCommand)
    .resolvesOnce({ Items: [{ expenseId: "a", createdAt: "2026-01-01" }], LastEvaluatedKey: { k: 1 } })
    .resolvesOnce({ Items: [{ expenseId: "b", createdAt: "2026-01-02" }] });

  const res = await (await handlerOf("getExpenses.js"))(event(MEMBER, { query: { tripId: TRIP } }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(json(res).expenses.map((e) => e.expenseId), ["b", "a"]);
  assert.equal(ddb.commandCalls(QueryCommand).length, 2);
});

test("postExpense validates input and stores cents", async () => {
  const handler = await handlerOf("postExpense.js");

  assert.equal((await handler(event(OWNER, { body: "{not json" }))).statusCode, 400);
  assert.equal((await handler(event(OWNER, { body: { ...validExpense, date: "2026-02-31" } }))).statusCode, 400);
  assert.equal((await handler(event(OWNER, { body: { ...validExpense, cost: -1 } }))).statusCode, 400);
  assert.equal(ddb.commandCalls(PutCommand).length, 0);

  ddb.on(PutCommand).resolves({});
  const res = await handler(event(MEMBER, { body: validExpense }));
  assert.equal(res.statusCode, 201);
  const item = ddb.commandCalls(PutCommand)[0].args[0].input.Item;
  assert.equal(item.userSub, MEMBER);
  assert.equal(item.costCents, 4150);
  assert.equal(item.tripId, TRIP);
});

test("putExpense lets a member edit an expense recorded by someone else in the trip", async () => {
  ddb.on(GetCommand, { TableName: "expenses" }).resolves({});
  ddb.on(QueryCommand).resolves({ Items: [{ userSub: OWNER, expenseId: "e1" }] });
  ddb.on(UpdateCommand).resolves({ Attributes: { expenseId: "e1", tripId: TRIP } });

  const res = await (await handlerOf("putExpense.js"))(
    event(MEMBER, { path: { expenseId: "e1" }, query: { tripId: TRIP }, body: validExpense })
  );
  assert.equal(res.statusCode, 200);
  assert.deepEqual(ddb.commandCalls(UpdateCommand)[0].args[0].input.Key, { userSub: OWNER, expenseId: "e1" });
});

test("deleteExpense refuses an expense that belongs to a different trip", async () => {
  // Caller owns the expense, but it lives in another trip.
  ddb.on(GetCommand, { TableName: "expenses" })
    .resolves({ Item: { userSub: OWNER, expenseId: "e1", tripId: "other-trip" } });

  const res = await (await handlerOf("deleteExpense.js"))(
    event(OWNER, { path: { expenseId: "e1" }, query: { tripId: TRIP } })
  );
  assert.equal(res.statusCode, 404);
  assert.equal(ddb.commandCalls(DeleteCommand).length, 0);
});

test("deleteExpense without tripId only reaches the caller's own expenses", async () => {
  ddb.on(DeleteCommand).rejects(conditionalFailure());
  const res = await (await handlerOf("deleteExpense.js"))(event(STRANGER, { path: { expenseId: "e1" } }));
  assert.equal(res.statusCode, 404);
  assert.deepEqual(ddb.commandCalls(DeleteCommand)[0].args[0].input.Key, { userSub: STRANGER, expenseId: "e1" });
});

// ── Payments ────────────────────────────────────────────────────────────────

test("deletePayment is pinned to the authorized trip", async () => {
  const handler = await handlerOf("deletePayment.js");

  ddb.on(DeleteCommand).resolves({});
  const ok = await handler(event(MEMBER, { path: { tripId: TRIP, paymentId: "p1" } }));
  assert.equal(ok.statusCode, 200);
  const input = ddb.commandCalls(DeleteCommand)[0].args[0].input;
  assert.equal(input.ConditionExpression, "tripId = :tripId");
  assert.deepEqual(input.ExpressionAttributeValues, { ":tripId": TRIP });

  ddb.on(DeleteCommand).rejects(conditionalFailure());
  const missing = await handler(event(MEMBER, { path: { tripId: TRIP, paymentId: "from-another-trip" } }));
  assert.equal(missing.statusCode, 404);
});

test("getPayments tolerates rows without createdAt", async () => {
  ddb.on(QueryCommand).resolves({ Items: [{ paymentId: "b", createdAt: "2026-01-02" }, { paymentId: "a" }] });
  const res = await (await handlerOf("getPayments.js"))(event(OWNER, { path: { tripId: TRIP } }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(json(res).payments.map((p) => p.paymentId), ["a", "b"]);
});

// ── Trips ───────────────────────────────────────────────────────────────────

test("deleteTrip by a non-owner changes nothing", async () => {
  ddb.on(DeleteCommand).rejects(conditionalFailure());
  const res = await (await handlerOf("deleteTrip.js"))(event(MEMBER, { path: { tripId: TRIP } }));
  assert.equal(res.statusCode, 403);
  assert.equal(ddb.commandCalls(DeleteCommand).length, 1);
  assert.equal(ddb.commandCalls(QueryCommand).length, 0);
  assert.equal(ddb.commandCalls(BatchWriteCommand).length, 0);
});

test("deleteTrip by the owner removes expenses, memberships, settings and payments", async () => {
  ddb.on(DeleteCommand).resolves({});
  ddb.on(QueryCommand, { TableName: "expenses" }).resolves({
    Items: [{ userSub: OWNER, expenseId: "e1" }, { userSub: MEMBER, expenseId: "e2" }],
  });
  ddb.on(QueryCommand, { TableName: "payments" }).resolves({ Items: [{ paymentId: "p1" }] });
  ddb.on(BatchWriteCommand).resolves({});

  const res = await (await handlerOf("deleteTrip.js"))(event(OWNER, { path: { tripId: TRIP } }));
  assert.equal(res.statusCode, 200);
  assert.equal(json(res).deletedExpenses, 2);

  const batches = ddb.commandCalls(BatchWriteCommand).map((c) => c.args[0].input.RequestItems);
  const deletedKeys = (table) =>
    batches.flatMap((b) => b[table] ?? []).map((r) => r.DeleteRequest.Key);
  assert.deepEqual(deletedKeys("expenses"), [
    { userSub: OWNER, expenseId: "e1" },
    { userSub: MEMBER, expenseId: "e2" },
  ]);
  assert.deepEqual(deletedKeys("TripMemberships"), [{ userSub: MEMBER, tripId: TRIP }]);
  assert.deepEqual(deletedKeys("payments"), [{ paymentId: "p1" }]);

  const singleDeletes = ddb.commandCalls(DeleteCommand).map((c) => c.args[0].input.TableName);
  assert.deepEqual(singleDeletes, ["trips", "TripSettings"]);
});

test("only the owner can invite, and the membership row records the real owner", async () => {
  const handler = await handlerOf("postTripMember.js");
  const invite = (sub, email) => handler(event(sub, { path: { tripId: TRIP }, body: { email } }));

  assert.equal((await invite(MEMBER, "new@example.com")).statusCode, 403);
  assert.equal((await invite(OWNER, 'x" or email ^= "')).statusCode, 400);
  assert.equal(cognito.commandCalls(ListUsersCommand).length, 0);

  cognito.on(ListUsersCommand).resolves({
    Users: [{ Attributes: [{ Name: "sub", Value: "new-sub" }, { Name: "email", Value: "new@example.com" }] }],
  });
  ddb.on(GetCommand, { TableName: "users" }).resolves({ Item: { firstName: "Alex" } });
  ddb.on(UpdateCommand).resolves({});
  ddb.on(PutCommand).resolves({});

  const res = await invite(OWNER, "  New@Example.com ");
  assert.equal(res.statusCode, 200);
  assert.equal(json(res).member.firstName, "Alex");
  assert.equal(cognito.commandCalls(ListUsersCommand)[0].args[0].input.Filter, 'email = "new@example.com"');
  const membership = ddb.commandCalls(PutCommand)[0].args[0].input.Item;
  assert.equal(membership.userSub, "new-sub");
  assert.equal(membership.ownerSub, OWNER);
});

test("inviting an existing member is a 409", async () => {
  cognito.on(ListUsersCommand).resolves({
    Users: [{ Attributes: [{ Name: "sub", Value: MEMBER }, { Name: "email", Value: "sam@example.com" }] }],
  });
  const res = await (await handlerOf("postTripMember.js"))(
    event(OWNER, { path: { tripId: TRIP }, body: { email: "sam@example.com" } })
  );
  assert.equal(res.statusCode, 409);
  assert.equal(ddb.commandCalls(UpdateCommand).length, 0);
});

test("a member can leave a trip but cannot remove others", async () => {
  ddb.on(GetCommand, { TableName: "TripSettings", Key: { tripId: TRIP } }).resolves({
    Item: { tripId: TRIP, members: [{ userId: MEMBER }, { userId: "third-sub" }] },
  });
  ddb.on(UpdateCommand).resolves({});
  ddb.on(DeleteCommand).resolves({});
  const handler = await handlerOf("deleteTripMember.js");

  const other = await handler(event(MEMBER, { path: { tripId: TRIP, userId: "third-sub" } }));
  assert.equal(other.statusCode, 403);
  assert.equal(ddb.commandCalls(UpdateCommand).length, 0);

  const self = await handler(event(MEMBER, { path: { tripId: TRIP, userId: MEMBER } }));
  assert.equal(self.statusCode, 200);
  assert.deepEqual(
    ddb.commandCalls(UpdateCommand)[0].args[0].input.ExpressionAttributeValues[":members"],
    [{ userId: "third-sub" }]
  );
});

test("renaming someone else's trip is refused", async () => {
  ddb.on(UpdateCommand).rejects(conditionalFailure());
  const res = await (await handlerOf("putTrip.js"))(
    event(MEMBER, { path: { tripId: TRIP }, body: { name: "Mine now" } })
  );
  assert.equal(res.statusCode, 403);
});

// ── Trip settings ───────────────────────────────────────────────────────────

test("getTripSettings reports the caller's role and reconciles stale names", async () => {
  ddb.on(GetCommand, { TableName: "TripSettings", Key: { tripId: TRIP } }).resolves({
    Item: {
      tripId: TRIP,
      people: ["Jenna", "sam"],
      members: [{ userId: MEMBER, email: "sam@example.com", firstName: "Sam", role: "member" }],
    },
  });
  const handler = await handlerOf("getTripSettings.js");

  const asMember = json(await handler(event(MEMBER, { path: { tripId: TRIP } })));
  assert.equal(asMember.role, "member");
  assert.deepEqual(asMember.people, ["Jenna", "Sam"]);

  const asOwner = json(await handler(event(OWNER, { path: { tripId: TRIP } })));
  assert.equal(asOwner.role, "owner");
});

test("putTripSettings rejects malformed budgets and split rules", async () => {
  const handler = await handlerOf("putTripSettings.js");
  const put = (body) => handler(event(OWNER, { path: { tripId: TRIP }, body }));

  assert.equal((await put({ categoryBudgets: [{ category: "Food", limitCents: "lots" }] })).statusCode, 400);
  assert.equal((await put({ splitRules: { defaultSplit: [{ name: "A", percentage: 140 }] } })).statusCode, 400);
  assert.equal((await put({ totalBudgetCents: -5 })).statusCode, 400);
  assert.equal(ddb.commandCalls(UpdateCommand).length, 0);

  ddb.on(UpdateCommand).resolves({});
  const ok = await put({
    people: [" Jenna ", ""],
    splitRules: { defaultSplit: [{ name: "Jenna", percentage: 60 }, { name: "Sam", percentage: 40 }] },
  });
  assert.equal(ok.statusCode, 200);
  const values = ddb.commandCalls(UpdateCommand)[0].args[0].input.ExpressionAttributeValues;
  assert.deepEqual(values[":people"], ["Jenna"]);
  assert.deepEqual(values[":splitRules"].categoryOverrides, []);
});

// ── CSV export ──────────────────────────────────────────────────────────────

test("export includes every member's expenses and neutralizes formulas", async () => {
  ddb.on(QueryCommand).resolves({
    Items: [
      { userSub: MEMBER, expenseId: "e2", date: "2026-07-05", description: '=HYPERLINK("http://x")', whoPaid: "Sam", category: "Food", costCents: 1250, createdAt: "2026-07-05T10:00:00Z" },
      { userSub: OWNER, expenseId: "e1", date: "2026-07-04", description: "Gas, snacks", whoPaid: "Jenna", category: "Gas", costCents: 4150, createdAt: "2026-07-04T10:00:00Z" },
    ],
  });
  const res = await (await handlerOf("exportTripCsv.js"))(event(MEMBER, { path: { tripId: TRIP } }));
  assert.equal(res.statusCode, 200);
  assert.equal(ddb.commandCalls(QueryCommand)[0].args[0].input.IndexName, "tripId-index");
  assert.deepEqual(res.body.trim().split("\n"), [
    "date,description,whoPaid,category,cost,createdAt,expenseId",
    '2026-07-04,"Gas, snacks",Jenna,Gas,41.50,2026-07-04T10:00:00Z,e1',
    '2026-07-05,"\'=HYPERLINK(""http://x"")",Sam,Food,12.50,2026-07-05T10:00:00Z,e2',
  ]);
});
