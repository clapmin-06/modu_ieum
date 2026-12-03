// Local-only admin gate. The admin tools use the Supabase service key, so they must never be reachable
// from a deployed copy of the app. Every admin page and API calls this before doing anything.
type Env = Record<string, string | undefined>;

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hostname(host: string | null | undefined) {
  const value = (host ?? "").trim().toLowerCase();
  if (value.startsWith("[")) return value.slice(0, value.indexOf("]") + 1);
  return value.replace(/:\d+$/, "");
}

/** True only when explicitly enabled, not on Vercel, and the request was addressed to a loopback host. */
export function adminAllowed(host: string | null | undefined, env: Env = process.env) {
  if (env.VERCEL || env.VERCEL_ENV) return false;
  if (env.MODUIEUM_ADMIN !== "1") return false;
  return loopback.has(hostname(host));
}

/** Blocks cross-site form posts and fetches aimed at the local admin API. */
export function sameOriginRequest(headers: { get(name: string): string | null }) {
  const site = headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = headers.get("origin");
  if (!origin) return site === "same-origin";
  try {
    return new URL(origin).host.toLowerCase() === (headers.get("host") ?? "").toLowerCase();
  } catch {
    return false;
  }
}

/** Reviewer name written to reviewed_by. Required so every approval is attributable to a person. */
export function reviewerName(env: Env = process.env) {
  const name = env.MODUIEUM_ADMIN_NAME?.trim();
  return name && name.length <= 60 ? name : null;
}

/** The Kakao map key is registered for "localhost" only, so IP-literal loopback visits are sent there. */
export function localhostRedirect(host: string | null | undefined, path: string) {
  const match = (host ?? "").trim().match(/^(?:127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/);
  return match ? "http://localhost" + (match[1] ? ":" + match[1] : "") + path : null;
}
