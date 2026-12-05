import { createHmac, timingSafeEqual } from "node:crypto";

const USER_ID_PATTERN = /^[0-9a-f-]{36}$/i;

function decodeSegment(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("Malformed identity token.");
  }
  return Buffer.from(value, "base64url");
}

/**
 * Verify a short-lived identity minted by platform/cloudflare-api only after
 * validating the user's HttpOnly NEXUS session against D1.
 * Never accept tenant/user identifiers from request JSON, query parameters,
 * or ordinary headers. The verified subject claim is the tenant key.
 */
export function verifyTenantIdentity(token, secret, now = Math.floor(Date.now() / 1000)) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error("WHATSAPP_IDENTITY_SECRET must contain at least 32 characters.");
  }
  if (typeof token !== "string" || token.length > 4096) {
    throw new Error("Missing or oversized NEXUS identity.");
  }

  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed NEXUS identity.");

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = JSON.parse(decodeSegment(encodedHeader).toString("utf8"));
  const claims = JSON.parse(decodeSegment(encodedPayload).toString("utf8"));
  if (header?.alg !== "HS256" || header?.typ !== "JWT") {
    throw new Error("Unsupported NEXUS identity algorithm.");
  }

  const expected = createHmac("sha256", secret)
    .update(encodedHeader + "." + encodedPayload, "utf8")
    .digest();
  const supplied = decodeSegment(encodedSignature);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new Error("Invalid NEXUS identity signature.");
  }

  if (typeof claims.sub !== "string" || !USER_ID_PATTERN.test(claims.sub) ||
      typeof claims.sid !== "string" || !USER_ID_PATTERN.test(claims.sid) ||
      claims.aud !== "nexus-whatsapp" || claims.scope !== "whatsapp" ||
      !Number.isInteger(claims.iat) || !Number.isInteger(claims.exp) ||
      claims.iat > now + 30 || claims.exp <= now ||
      claims.exp <= claims.iat || claims.exp - claims.iat > 60) {
    throw new Error("Expired or invalid NEXUS identity claims.");
  }

  return Object.freeze({
    tenantId: claims.sub,
    sessionId: claims.sid,
    issuedAt: claims.iat,
    expiresAt: claims.exp
  });
}
