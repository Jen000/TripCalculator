import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, parseJsonBody, withErrorHandling } from "./http.js";
import { requireTripAccess } from "./access.js";
import { parseExpenseFields } from "./expenseInput.js";

const TABLE_NAME = process.env.EXPENSES_TABLE;

export const handler = withErrorHandling("POST /expenses", async (event) => {
  if (!TABLE_NAME) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const body = parseJsonBody(event, { required: true });
  const { tripId } = body;
  if (!tripId || typeof tripId !== "string") {
    return response(400, { message: "tripId is required" });
  }
  const fields = parseExpenseFields(body);

  await requireTripAccess(userSub, tripId);

  const item = {
    userSub,                         // PK — the member who recorded it
    expenseId: randomUUID(),         // SK
    createdAt: new Date().toISOString(),
    tripId,
    ...fields,
  };

  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));

  return response(201, { message: "Expense created", expense: item });
});
