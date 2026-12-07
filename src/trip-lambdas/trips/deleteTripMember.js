import { UpdateCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { withErrorHandling } from "./http.js";
import { requireTripAccess } from "./access.js";

const TABLE_NAME = process.env.TRIP_SETTINGS_TABLE;
const TRIP_MEMBERSHIPS_TABLE = process.env.TRIP_MEMBERSHIPS_TABLE;

export const handler = withErrorHandling(
  "DELETE /trips/{tripId}/members/{userId}",
  async (event) => {
    const userSub = getUserSub(event);
    if (!userSub) return response(401, { message: "Unauthorized" });

    const tripId = event.pathParameters?.tripId;
    const targetUserId = event.pathParameters?.userId;
    if (!tripId || !targetUserId) return response(400, { message: "Missing tripId or userId" });

    // The owner can remove anyone; a member can only remove themselves (leave).
    const { role, settings } = await requireTripAccess(userSub, tripId);
    if (role !== "owner" && targetUserId !== userSub) {
      return response(403, { message: "Only the trip owner can remove other members." });
    }

    const members = settings?.members ?? [];
    const filtered = members.filter((m) => m.userId !== targetUserId);
    if (filtered.length === members.length) {
      return response(404, { message: "Member not found" });
    }

    await ddb.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { tripId },
      UpdateExpression: "SET members = :members",
      ExpressionAttributeValues: { ":members": filtered },
    }));

    if (TRIP_MEMBERSHIPS_TABLE) {
      try {
        await ddb.send(new DeleteCommand({
          TableName: TRIP_MEMBERSHIPS_TABLE,
          Key: { userSub: targetUserId, tripId },
        }));
      } catch (err) {
        // Non-fatal: TripSettings.members is the source of truth. A stale row
        // only leaves a phantom trip in that user's list — its data stays
        // protected by the access check on every trip endpoint.
        console.error("Failed to delete TripMemberships row:", err.message);
      }
    }

    return response(200, { message: "Member removed" });
  }
);
