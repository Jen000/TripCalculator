import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./db.js";
import { response } from "./response.js";
import { getUserSub } from "./auth.js";
import { HttpError, parseJsonBody, withErrorHandling } from "./http.js";
import { requireTripAccess } from "./access.js";

const TABLE_NAME = process.env.TRIP_SETTINGS_TABLE;

const MAX_LIST = 100;

function cleanStringList(value, field) {
  if (!Array.isArray(value)) throw new HttpError(400, `${field} must be an array`);
  if (value.length > MAX_LIST) throw new HttpError(400, `${field} has too many entries`);
  return value.map((v) => String(v).trim().slice(0, 100)).filter(Boolean);
}

function isCents(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}

function cleanCategoryBudgets(value) {
  if (!Array.isArray(value) || value.length > MAX_LIST) {
    throw new HttpError(400, "categoryBudgets must be an array");
  }
  return value.map((cb) => {
    if (!cb || typeof cb.category !== "string" || !cb.category.trim() || !isCents(cb.limitCents)) {
      throw new HttpError(400, "Each category budget needs a category and a non-negative limitCents");
    }
    return { category: cb.category.trim(), limitCents: Math.round(cb.limitCents) };
  });
}

function cleanPersonSplits(value, field) {
  if (!Array.isArray(value) || value.length > MAX_LIST) {
    throw new HttpError(400, `${field} must be an array`);
  }
  return value.map((p) => {
    const pct = p?.percentage;
    if (!p || typeof p.name !== "string" || !p.name.trim() ||
        typeof pct !== "number" || !Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw new HttpError(400, `Each ${field} entry needs a name and a percentage between 0 and 100`);
    }
    return { name: p.name.trim(), percentage: pct };
  });
}

function cleanSplitRules(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "splitRules must be an object");
  }
  const overrides = value.categoryOverrides ?? [];
  if (!Array.isArray(overrides) || overrides.length > MAX_LIST) {
    throw new HttpError(400, "splitRules.categoryOverrides must be an array");
  }
  return {
    defaultSplit: cleanPersonSplits(value.defaultSplit ?? [], "splitRules.defaultSplit"),
    categoryOverrides: overrides.map((o) => {
      if (!o || typeof o.category !== "string" || !o.category.trim()) {
        throw new HttpError(400, "Each category override needs a category");
      }
      return {
        category: o.category.trim(),
        people: cleanPersonSplits(o.people ?? [], "splitRules.categoryOverrides.people"),
      };
    }),
  };
}

export const handler = withErrorHandling("PUT /trips/{tripId}/settings", async (event) => {
  const userSub = getUserSub(event);
  if (!userSub) return response(401, { message: "Unauthorized" });

  const tripId = event.pathParameters?.tripId;
  if (!tripId) return response(400, { message: "Missing tripId" });

  const { categories, totalBudgetCents, categoryBudgets, people, splitRules } =
    parseJsonBody(event, { required: true });

  // Only update what was sent. tripId is the partition key and must never
  // appear in the update expression; members are managed by the member
  // endpoints, not here.
  const updates = ["updatedAt = :updatedAt"];
  const values = { ":updatedAt": new Date().toISOString() };

  if (categories !== undefined) {
    updates.push("categories = :categories");
    values[":categories"] = cleanStringList(categories, "categories");
  }

  if (totalBudgetCents !== undefined) {
    if (totalBudgetCents !== null && !isCents(totalBudgetCents)) {
      return response(400, { message: "Invalid totalBudgetCents" });
    }
    updates.push("totalBudgetCents = :totalBudgetCents");
    values[":totalBudgetCents"] = totalBudgetCents === null ? null : Math.round(totalBudgetCents);
  }

  if (categoryBudgets !== undefined) {
    updates.push("categoryBudgets = :categoryBudgets");
    values[":categoryBudgets"] = cleanCategoryBudgets(categoryBudgets);
  }

  if (people !== undefined) {
    updates.push("people = :people");
    values[":people"] = cleanStringList(people, "people");
  }

  if (splitRules !== undefined) {
    updates.push("splitRules = :splitRules");
    values[":splitRules"] = cleanSplitRules(splitRules);
  }

  await requireTripAccess(userSub, tripId);

  await ddb.send(new UpdateCommand({
    TableName: TABLE_NAME,
    Key: { tripId },
    UpdateExpression: `SET ${updates.join(", ")}`,
    ExpressionAttributeValues: values,
  }));

  return response(200, { message: "Settings saved", tripId });
});
