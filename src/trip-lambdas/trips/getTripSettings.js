import { BatchGetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { withErrorHandling } from "./http.js";
import { requireTripAccess } from "./access.js";

const USERS_TABLE = process.env.USERS_TABLE;

const DEFAULT_CATEGORIES = [
  "Lodging", "Gas", "Food", "Coffee", "Groceries", "Activities",
  "Park Fees", "Transit / Parking", "Shopping", "Flights", "Rental Car", "Misc",
];

// Overlay each member's current profile firstName so display names reflect
// the user's profile today, not a snapshot taken at invite time.
async function withCurrentFirstNames(members) {
  const keys = [...new Set(members.map((m) => m.userId).filter(Boolean))]
    .map((userSub) => ({ userSub }));
  if (!USERS_TABLE || keys.length === 0) return members;

  try {
    const nameBySub = new Map();
    for (let i = 0; i < keys.length; i += 100) {
      const res = await ddb.send(new BatchGetCommand({
        RequestItems: { [USERS_TABLE]: { Keys: keys.slice(i, i + 100) } },
      }));
      for (const u of res.Responses?.[USERS_TABLE] ?? []) {
        if (u.userSub && u.firstName) nameBySub.set(u.userSub, u.firstName);
      }
    }
    return members.map((m) => ({
      ...m,
      firstName: nameBySub.get(m.userId) ?? m.firstName ?? null,
    }));
  } catch (err) {
    console.warn("Could not enrich member firstNames:", err.message);
    return members;
  }
}

export const handler = withErrorHandling("GET /trips/{tripId}/settings", async (event) => {
  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const tripId = event.pathParameters?.tripId;
  if (!tripId) return response(400, { message: "Missing tripId" });

  const { role, settings: item } = await requireTripAccess(userSub, tripId);

  const members = await withCurrentFirstNames(item?.members ?? []);

  // Reconcile the stored people list against current member names. If a stored
  // entry matches a member's email prefix, replace it with that member's
  // current firstName so the "Who Paid" dropdown and Settle Up page show the
  // real name rather than a stale email-prefix snapshot.
  const emailPrefixToName = new Map(
    members
      .filter((m) => m.firstName && m.email)
      .map((m) => [m.email.split("@")[0].toLowerCase(), m.firstName])
  );
  const people = (item?.people ?? []).map((name) =>
    emailPrefixToName.get(String(name).toLowerCase()) ?? name
  );

  return response(200, {
    tripId,
    role,
    categories: item?.categories ?? DEFAULT_CATEGORIES,
    totalBudgetCents: item?.totalBudgetCents ?? null,
    categoryBudgets: item?.categoryBudgets ?? [],
    members,
    people,
    splitRules: item?.splitRules ?? { defaultSplit: [], categoryOverrides: [] },
  });
});
