import { DeleteCommand, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";
import { ddb, queryAll } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, parseJsonBody, requireString, withErrorHandling } from "./http.js";
import { isValidDateStr } from "./expenseInput.js";
import { parseCents, parseReceiptItems, parseShares } from "./splitInput.js";

// One-off receipt splits that don't belong to a trip. Each split is private
// to the user who created it (partition key = their sub); the people in it
// are just names and don't need accounts.
//
// Routes (all served by this one function):
//   GET    /splits
//   POST   /splits
//   PUT    /splits/{splitId}
//   DELETE /splits/{splitId}

const TABLE_NAME = process.env.SPLITS_TABLE;

function parseSplit(body) {
  const title = requireString(body.title, "title", 100);
  if (!isValidDateStr(body.date)) throw new HttpError(400, "date must be a valid YYYY-MM-DD date");
  const paidBy = requireString(body.paidBy, "paidBy", 100);

  const taxCents = parseCents(body.taxCents, "taxCents");
  const tipCents = parseCents(body.tipCents, "tipCents");
  const receiptItems = parseReceiptItems(body.receiptItems ?? []);
  const itemsCents = receiptItems.reduce((a, i) => a + i.priceCents, 0);
  const totalCents = itemsCents + taxCents + tipCents;
  if (totalCents <= 0) throw new HttpError(400, "The split total must be more than zero");

  const shares = parseShares(body.shares, totalCents);
  const names = new Set(shares.map((s) => s.name.toLowerCase()));
  if (!names.has(paidBy.toLowerCase())) {
    throw new HttpError(400, "paidBy must be one of the people in the split");
  }

  // Names (other than the payer) who have paid the payer back.
  const settled = Array.isArray(body.settled)
    ? [...new Set(body.settled.filter((n) => typeof n === "string" && names.has(n.toLowerCase())))]
    : [];

  return { title, date: body.date, paidBy, taxCents, tipCents, totalCents, receiptItems, shares, settled };
}

function listSplits(userSub) {
  return queryAll({
    TableName: TABLE_NAME,
    KeyConditionExpression: "userSub = :u",
    ExpressionAttributeValues: { ":u": userSub },
  }).then((items) =>
    items.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") ||
      (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
  );
}

export const handler = withErrorHandling("/splits", async (event) => {
  if (!TABLE_NAME) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  // HTTP API payload v2 (requestContext.http.method) or v1 (httpMethod).
  const method = (event.requestContext?.http?.method ?? event.httpMethod ?? "").toUpperCase();
  const splitId = event.pathParameters?.splitId;

  if (!splitId) {
    if (method === "GET") return response(200, { splits: await listSplits(userSub) });

    if (method === "POST") {
      const now = new Date().toISOString();
      const split = {
        userSub,
        splitId: randomUUID(),
        ...parseSplit(parseJsonBody(event, { required: true })),
        createdAt: now,
        updatedAt: now,
      };
      await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: split }));
      return response(201, { split });
    }
  } else {
    const key = { userSub, splitId };

    if (method === "PUT") {
      const fields = parseSplit(parseJsonBody(event, { required: true }));
      const existing = await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: key }));
      if (!existing.Item) return response(404, { message: "Split not found" });

      const split = {
        ...fields,
        userSub,
        splitId,
        createdAt: existing.Item.createdAt,
        updatedAt: new Date().toISOString(),
      };
      try {
        await ddb.send(new PutCommand({
          TableName: TABLE_NAME,
          Item: split,
          ConditionExpression: "attribute_exists(splitId)",
        }));
      } catch (err) {
        if (err.name === "ConditionalCheckFailedException") {
          return response(404, { message: "Split not found" });
        }
        throw err;
      }
      return response(200, { split });
    }

    if (method === "DELETE") {
      try {
        await ddb.send(new DeleteCommand({
          TableName: TABLE_NAME,
          Key: key,
          ConditionExpression: "attribute_exists(splitId)",
        }));
      } catch (err) {
        if (err.name === "ConditionalCheckFailedException") {
          return response(404, { message: "Split not found" });
        }
        throw err;
      }
      return response(200, { message: "Split deleted" });
    }
  }

  return response(405, { message: "Method not allowed" });
});
