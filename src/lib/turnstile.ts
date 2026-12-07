import crypto from "node:crypto";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TOKEN_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;

type SiteverifyResponse = {
  success?: boolean;
  "error-codes"?: string[];
  hostname?: string;
  action?: string;
  cdata?: string;
};

export type TurnstileVerifyResult =
  | { ok: true; hostname?: string }
  | { ok: false; status: number; code: string; message: string };

const consumedTokens = new Map<string, number>();
const inFlightTokens = new Set<string>();

function pruneConsumedTokens(now: number) {
  consumedTokens.forEach((expiresAt, key) => {
    if (expiresAt <= now) {
      consumedTokens.delete(key);
    }
  });
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function resetTurnstileTokenCacheForTests() {
  consumedTokens.clear();
  inFlightTokens.clear();
}

/**
 * Verifies a Cloudflare Turnstile token server-side via Siteverify and enforces
 * single-use semantics so each token can be verified at most once.
 */
export async function verifyTurnstileToken({
  token,
  remoteIp,
  secretKey,
  fetchImpl = fetch,
}: {
  token: string | null | undefined;
  remoteIp?: string | null;
  secretKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<TurnstileVerifyResult> {
  const trimmed = typeof token === "string" ? token.trim() : "";
  if (!trimmed || trimmed.length > 2048) {
    return {
      ok: false,
      status: 400,
      code: "missing-token",
      message: "Please complete the security verification check before submitting.",
    };
  }

  const secret = (secretKey ?? process.env.TURNSTILE_SECRET_KEY)?.trim();
  if (!secret) {
    return {
      ok: false,
      status: 500,
      code: "misconfigured",
      message: "Security verification is not configured on the server.",
    };
  }

  const now = Date.now();
  pruneConsumedTokens(now);

  const tokenHash = hashToken(trimmed);
  if (inFlightTokens.has(tokenHash) || consumedTokens.has(tokenHash)) {
    return {
      ok: false,
      status: 400,
      code: "duplicate-token",
      message: "Your security check expired or was already used. Please verify again.",
    };
  }

  inFlightTokens.add(tokenHash);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const body = new URLSearchParams();
    body.set("secret", secret);
    body.set("response", trimmed);
    body.set("idempotency_key", crypto.randomUUID());
    if (remoteIp && remoteIp !== "unknown") {
      body.set("remoteip", remoteIp);
    }

    const res = await fetchImpl(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      cache: "no-store",
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        ok: false,
        status: 503,
        code: "siteverify-http-error",
        message: "Security verification service is temporarily unavailable. Please try again.",
      };
    }

    const payload = (await res.json()) as SiteverifyResponse;
    consumedTokens.set(tokenHash, Date.now() + TOKEN_TTL_MS);

    if (!payload.success) {
      const codes = Array.isArray(payload["error-codes"]) ? payload["error-codes"] : [];
      const isExpiredOrDup = codes.includes("timeout-or-duplicate");
      return {
        ok: false,
        status: isExpiredOrDup ? 400 : 403,
        code: codes[0] || "verification-failed",
        message: isExpiredOrDup
          ? "Your security verification expired or was already used. Please verify again."
          : "Security verification failed. Please complete the check and try again.",
      };
    }

    return { ok: true, hostname: payload.hostname };
  } catch (err) {
    console.error("Cloudflare Turnstile Siteverify failed:", err);
    return {
      ok: false,
      status: 503,
      code: "service-unavailable",
      message: "Could not reach security verification service. Please try again.",
    };
  } finally {
    clearTimeout(timeoutId);
    inFlightTokens.delete(tokenHash);
  }
}
