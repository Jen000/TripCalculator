import { UpdateCommand, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, parseJsonBody, requireString, withErrorHandling } from "./http.js";
import { requireTripAccess } from "./access.js";

const TABLE_NAME = process.env.TRIP_SETTINGS_TABLE;
const TRIP_MEMBERSHIPS_TABLE = process.env.TRIP_MEMBERSHIPS_TABLE;
const USERS_TABLE = process.env.USERS_TABLE;
const USER_POOL_ID = process.env.COGNITO_USER_POOL_ID;

const cognito = new CognitoIdentityProviderClient({});

// Deliberately strict: the address is interpolated into a Cognito filter
// string, so quotes, backslashes and whitespace must never get through.
const EMAIL_RE = /^[^\s"'\\@]+@[^\s"'\\@]+\.[^\s"'\\@]+$/;

export const handler = withErrorHandling("POST /trips/{tripId}/members", async (event) => {
  if (!USER_POOL_ID) throw new HttpError(500, "Server misconfigured");

  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const tripId = event.pathParameters?.tripId;
  if (!tripId) return response(400, { message: "Missing tripId" });

  const body = parseJsonBody(event, { required: true });
  const email = requireString(body.email, "email", 254).toLowerCase();
  if (!EMAIL_RE.test(email)) return response(400, { message: "Please enter a valid email address." });

  // Only the owner may invite. This also guarantees the ownerSub written to
  // TripMemberships below is really the trip's owner.
  const { settings } = await requireTripAccess(userSub, tripId, { ownerOnly: true });

  // 1. Look up the Cognito user by email
  const cognitoRes = await cognito.send(new ListUsersCommand({
    UserPoolId: USER_POOL_ID,
    Filter: `email = "${email}"`,
    Limit: 1,
  }));

  const cognitoUser = cognitoRes.Users?.[0];
  if (!cognitoUser) {
    return response(404, { message: "No account found with that email address." });
  }

  const attr = (name) => cognitoUser.Attributes?.find((a) => a.Name === name)?.Value;
  const invitedSub = attr("sub");
  const invitedEmail = attr("email") ?? email;

  if (!invitedSub) throw new Error("Cognito user has no sub attribute");
  if (invitedSub === userSub) return response(400, { message: "You can't invite yourself." });

  if ((settings?.members ?? []).some((m) => m.userId === invitedSub)) {
    return response(409, { message: "That user is already a member of this trip." });
  }

  // 2. Look up the invited user's display name from their profile
  let invitedFirstName = null;
  if (USERS_TABLE) {
    try {
      const userRecord = await ddb.send(new GetCommand({
        TableName: USERS_TABLE,
        Key: { userSub: invitedSub },
      }));
      invitedFirstName = userRecord.Item?.firstName ?? null;
    } catch (err) {
      console.warn("Could not fetch invited user's firstName:", err.message);
    }
  }

  // 3. Append the new member (tripId is the key — never in the expression)
  const newMember = {
    userId: invitedSub,
    email: invitedEmail,
    ...(invitedFirstName ? { firstName: invitedFirstName } : {}),
    role: "member",
    addedAt: new Date().toISOString(),
  };

  await ddb.send(new UpdateCommand({
    TableName: TABLE_NAME,
    Key: { tripId },
    UpdateExpression: "SET members = list_append(if_not_exists(members, :empty), :newMember)",
    ExpressionAttributeValues: {
      ":empty": [],
      ":newMember": [newMember],
    },
  }));

  // 4. Membership row so GET /trips can find shared trips without scanning.
  if (TRIP_MEMBERSHIPS_TABLE) {
    try {
      await ddb.send(new PutCommand({
        TableName: TRIP_MEMBERSHIPS_TABLE,
        Item: {
          userSub: invitedSub,
          tripId,
          ownerSub: userSub,
          addedAt: newMember.addedAt,
        },
      }));
    } catch (err) {
      // Non-fatal: TripSettings.members is still the source of truth.
      console.error("Failed to write TripMemberships row:", err.message);
    }
  }

  return response(200, { message: "Member added", member: newMember });
});
