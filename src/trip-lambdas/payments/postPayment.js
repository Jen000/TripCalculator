import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, parseJsonBody, requireString, withErrorHandling } from "./http.js";
import { requireTripAccess } from "./access.js";

const TABLE_NAME = process.env.PAYMENTS_TABLE;

export const handler = withErrorHandling("POST /trips/{tripId}/payments", async (event) => {
  if (!TABLE_NAME) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const tripId = event.pathParameters?.tripId;
  if (!tripId) return response(400, { message: "Missing tripId" });

  const body = parseJsonBody(event, { required: true });
  const fromUser = requireString(body.fromUser, "fromUser", 100);
  const toUser = requireString(body.toUser, "toUser", 100);

  const amount = Number(body.amountCents);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e11) {
    return response(400, { message: "Invalid amountCents" });
  }

  let note = null;
  if (body.note != null) {
    if (typeof body.note !== "string") return response(400, { message: "note must be a string" });
    note = body.note.trim().slice(0, 500) || null;
  }

  await requireTripAccess(userSub, tripId);

  const payment = {
    paymentId: randomUUID(),
    tripId,
    fromUser,
    toUser,
    amountCents: Math.round(amount),
    note,
    recordedBy: userSub,
    createdAt: new Date().toISOString(),
  };

  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: payment }));

  return response(201, { message: "Payment recorded", payment });
});
