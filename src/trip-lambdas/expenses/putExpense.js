import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, parseJsonBody, withErrorHandling } from "./http.js";
import { findExpenseInTrip, requireTripAccess } from "./access.js";
import { parseExpenseFields } from "./expenseInput.js";

const TABLE_NAME = process.env.EXPENSES_TABLE;

export const handler = withErrorHandling("PUT /expenses/{expenseId}", async (event) => {
  if (!TABLE_NAME) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const expenseId = event.pathParameters?.expenseId;
  if (!expenseId) return response(400, { message: "Missing expenseId" });

  const fields = parseExpenseFields(parseJsonBody(event, { required: true }));

  // Expenses are keyed by (creator's userSub, expenseId). When the client
  // passes ?tripId=, any member of that trip may edit the expense, so resolve
  // the real key through the trip. Without it, only the caller's own expenses
  // are reachable.
  const tripId = event.queryStringParameters?.tripId;
  let key = { userSub, expenseId };
  if (tripId) {
    await requireTripAccess(userSub, tripId);
    key = await findExpenseInTrip(TABLE_NAME, userSub, tripId, expenseId);
    if (!key) return response(404, { message: "Expense not found" });
  }

  try {
    // ConditionExpression: 404 instead of silently creating a ghost record.
    // ALL_NEW returns tripId/createdAt too so the client state stays complete.
    const values = {
      ":date": fields.date,
      ":description": fields.description,
      ":whoPaid": fields.whoPaid,
      ":category": fields.category,
      ":costCents": fields.costCents,
      ":updatedAt": new Date().toISOString(),
    };
    let updateExpression = `SET #dt = :date, description = :description, whoPaid = :whoPaid,
        category = :category, costCents = :costCents, updatedAt = :updatedAt`;

    // An edit that doesn't resend the itemized split drops it: the old shares
    // may no longer add up to the new cost.
    if (fields.shares) {
      updateExpression += ", shares = :shares, receiptItems = :receiptItems";
      values[":shares"] = fields.shares;
      values[":receiptItems"] = fields.receiptItems ?? [];
    } else {
      updateExpression += " REMOVE shares, receiptItems";
    }

    const result = await ddb.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: key,
      ConditionExpression: "attribute_exists(expenseId)",
      UpdateExpression: updateExpression,
      ExpressionAttributeNames: { "#dt": "date" },
      ExpressionAttributeValues: values,
      ReturnValues: "ALL_NEW",
    }));

    return response(200, { message: "Expense updated", expense: result.Attributes });
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") {
      return response(404, { message: "Expense not found" });
    }
    throw err;
  }
});
