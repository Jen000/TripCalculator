import { response } from "./response.js";

// Thrown by handlers/helpers to short-circuit with a specific HTTP status.
export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = "HttpError";
    this.statusCode = statusCode;
  }
}

// Parses the JSON request body. API Gateway may base64-encode it.
export function parseJsonBody(event, { required = false } = {}) {
  let raw = event?.body;
  if (raw == null || raw === "") {
    if (required) throw new HttpError(400, "Missing request body");
    return {};
  }
  if (event.isBase64Encoded) raw = Buffer.from(raw, "base64").toString("utf8");

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(400, "Request body must be a JSON object");
  }
  return parsed;
}

// Trims a required string field and enforces a maximum length.
export function requireString(value, field, maxLength = 200) {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, `${field} is required`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new HttpError(400, `${field} must be ${maxLength} characters or fewer`);
  }
  return trimmed;
}

// Wraps a handler so HttpErrors become their status code and anything else is
// logged and returned as a generic 500 (internal error text never reaches the
// client).
export function withErrorHandling(label, fn) {
  return async (event) => {
    try {
      return await fn(event);
    } catch (err) {
      if (err instanceof HttpError) {
        return response(err.statusCode, { message: err.message });
      }
      console.error(`${label} error:`, err);
      return response(500, { message: "Internal server error" });
    }
  };
}
