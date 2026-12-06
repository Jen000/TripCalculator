import { fetchAuthSession } from "aws-amplify/auth";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL as string | undefined;

function requireApiBaseUrl(): string {
  if (!API_BASE_URL) {
    throw new Error("VITE_API_BASE_URL is missing. Check .env and restart Vite.");
  }
  return API_BASE_URL.replace(/\/+$/, "");
}

/** Error thrown for any non-2xx API response. `message` is safe to show to the user. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function readErrorMessage(res: Response): Promise<string> {
  const text = (await res.text().catch(() => "")).trim();
  try {
    const json = text ? JSON.parse(text) : null;
    const msg = json?.message ?? json?.error;
    if (typeof msg === "string" && msg) return msg;
  } catch {
    // not JSON — fall through to the raw text
  }
  return text || `Request failed (${res.status})`;
}

/**
 * fetch() against the API with the signed-in user's ID token attached.
 * Rejects with an ApiError for non-2xx responses.
 */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const session = await fetchAuthSession();
  const token = session.tokens?.idToken?.toString();
  if (!token) throw new ApiError(401, "Your session has expired. Please sign in again.");

  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init?.body != null && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${requireApiBaseUrl()}${path}`, { ...init, headers });
  if (!res.ok) throw new ApiError(res.status, await readErrorMessage(res));
  return res;
}

/** apiFetch() + JSON body parsing. */
export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  return (await res.json()) as T;
}
