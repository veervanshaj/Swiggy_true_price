import crypto from "crypto";
import zlib from "zlib";
import type { Request, Response } from "express";
import { config } from "../config.js";

export const SESSION_COOKIE_PREFIX = "tp_swg";
export const SESSION_COUNT_COOKIE = `${SESSION_COOKIE_PREFIX}.n`;
export const PKCE_COOKIE_NAME = "tp_swg_pkce";
export const MAX_CHUNK_BYTES = 3600; // Leaves safe headroom under browser 4,096-byte cookie limit
export const MAX_SESSION_CHUNKS = 8; // Up to ~28.8 KB encrypted+compressed payload
const SESSION_MAX_AGE_SEC = 30 * 24 * 3600; // 30 days (matches Swiggy sliding session lifetime)
const PKCE_MAX_AGE_SEC = 10 * 60; // 10 minutes

export interface StoredOAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  tokenType: string;
  scope?: string;
  clientId: string;
}

export interface StoredPkcePayload {
  state: string;
  codeVerifier: string;
  clientId: string;
  createdAt: number;
}

function deriveAesKey(secret: string): Buffer {
  return crypto.createHash("sha256").update(secret).digest();
}

function encryptAndCompress(payload: unknown): string {
  const json = JSON.stringify(payload);
  const compressed = zlib.deflateRawSync(Buffer.from(json, "utf8"));
  const key = deriveAesKey(config.sessionSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}`;
}

function decryptAndDecompress<T>(encoded: string): T | null {
  try {
    const parts = encoded.split(".");
    if (parts.length !== 4 || parts[0] !== "v1") return null;
    const [, ivB64, tagB64, dataB64] = parts;
    const key = deriveAesKey(config.sessionSecret);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    const compressed = Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64url")),
      decipher.final()
    ]);
    const json = zlib.inflateRawSync(compressed).toString("utf8");
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    const rawVal = part.slice(eq + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(rawVal);
    } catch {
      out[name] = rawVal;
    }
  }
  return out;
}

export function shouldUseSecureCookie(req?: Request): boolean {
  if (process.env.NODE_ENV === "production") return true;
  if (config.frontendUrl.startsWith("https://")) return true;
  if (!req) return false;
  if (req.secure) return true;
  const fwdProto = req.headers["x-forwarded-proto"];
  if (typeof fwdProto === "string" && fwdProto.split(",")[0]?.trim() === "https") {
    return true;
  }
  return false;
}

function serializeCookie(
  name: string,
  value: string,
  options: { maxAge: number; secure: boolean; httpOnly?: boolean; sameSite?: "Lax" | "Strict" }
): string {
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=/`,
    `Max-Age=${options.maxAge}`,
    `SameSite=${options.sameSite ?? "Lax"}`
  ];
  if (options.httpOnly !== false) attrs.push("HttpOnly");
  if (options.secure) attrs.push("Secure");
  return attrs.join("; ");
}

export function splitIntoChunks(encoded: string, maxChunkBytes = MAX_CHUNK_BYTES): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < encoded.length; i += maxChunkBytes) {
    chunks.push(encoded.slice(i, i + maxChunkBytes));
  }
  return chunks;
}

export function buildSessionSetCookies(tokens: StoredOAuthTokens, secure: boolean): string[] {
  const encoded = encryptAndCompress(tokens);
  const chunks = splitIntoChunks(encoded, MAX_CHUNK_BYTES);
  if (chunks.length > MAX_SESSION_CHUNKS) {
    throw new Error(
      `Encrypted OAuth session exceeds maximum safe cookie budget (${chunks.length} > ${MAX_SESSION_CHUNKS} chunks).`
    );
  }

  const headers: string[] = [];
  headers.push(serializeCookie(SESSION_COUNT_COOKIE, String(chunks.length), { maxAge: SESSION_MAX_AGE_SEC, secure }));
  for (let i = 0; i < MAX_SESSION_CHUNKS; i++) {
    if (i < chunks.length) {
      headers.push(
        serializeCookie(`${SESSION_COOKIE_PREFIX}.${i}`, chunks[i], {
          maxAge: SESSION_MAX_AGE_SEC,
          secure
        })
      );
    } else {
      // Clear any leftover stale chunks from a previously larger session
      headers.push(serializeCookie(`${SESSION_COOKIE_PREFIX}.${i}`, "", { maxAge: 0, secure }));
    }
  }
  return headers;
}

export function buildClearSessionCookies(secure: boolean): string[] {
  const headers: string[] = [
    serializeCookie(SESSION_COUNT_COOKIE, "", { maxAge: 0, secure }),
    serializeCookie(PKCE_COOKIE_NAME, "", { maxAge: 0, secure })
  ];
  for (let i = 0; i < MAX_SESSION_CHUNKS; i++) {
    headers.push(serializeCookie(`${SESSION_COOKIE_PREFIX}.${i}`, "", { maxAge: 0, secure }));
  }
  return headers;
}

export function readSessionTokensFromCookieHeader(cookieHeader?: string): StoredOAuthTokens | null {
  const cookies = parseCookies(cookieHeader);
  const countRaw = cookies[SESSION_COUNT_COOKIE];
  if (!countRaw) return null;
  const count = Number(countRaw);
  if (!Number.isInteger(count) || count < 1 || count > MAX_SESSION_CHUNKS) return null;

  let combined = "";
  for (let i = 0; i < count; i++) {
    const chunk = cookies[`${SESSION_COOKIE_PREFIX}.${i}`];
    if (!chunk) return null;
    combined += chunk;
  }

  const parsed = decryptAndDecompress<StoredOAuthTokens>(combined);
  if (!parsed || typeof parsed.accessToken !== "string" || !parsed.accessToken) {
    return null;
  }
  return parsed;
}

export function readSessionTokensFromRequest(req: Request): StoredOAuthTokens | null {
  return readSessionTokensFromCookieHeader(req.headers.cookie);
}

export function writeSessionCookies(req: Request, res: Response, tokens: StoredOAuthTokens): void {
  if (res.headersSent) return;
  const cookies = buildSessionSetCookies(tokens, shouldUseSecureCookie(req));
  for (const c of cookies) {
    res.append("Set-Cookie", c);
  }
}

export function clearSessionCookies(req: Request, res: Response): void {
  if (res.headersSent) return;
  const cookies = buildClearSessionCookies(shouldUseSecureCookie(req));
  for (const c of cookies) {
    res.append("Set-Cookie", c);
  }
}

export function writePkceCookie(req: Request, res: Response, pkce: StoredPkcePayload): void {
  if (res.headersSent) return;
  const encoded = encryptAndCompress(pkce);
  res.append(
    "Set-Cookie",
    serializeCookie(PKCE_COOKIE_NAME, encoded, {
      maxAge: PKCE_MAX_AGE_SEC,
      secure: shouldUseSecureCookie(req)
    })
  );
}

export function readPkceCookie(req: Request): StoredPkcePayload | null {
  const cookies = parseCookies(req.headers.cookie);
  const raw = cookies[PKCE_COOKIE_NAME];
  if (!raw) return null;
  const parsed = decryptAndDecompress<StoredPkcePayload>(raw);
  if (!parsed || !parsed.state || !parsed.codeVerifier || !parsed.clientId) return null;
  if (Date.now() - parsed.createdAt > PKCE_MAX_AGE_SEC * 1000) return null;
  return parsed;
}

export function clearPkceCookie(req: Request, res: Response): void {
  if (res.headersSent) return;
  res.append("Set-Cookie", serializeCookie(PKCE_COOKIE_NAME, "", { maxAge: 0, secure: shouldUseSecureCookie(req) }));
}

export function deriveUserIsolationKey(tokens: StoredOAuthTokens): string {
  let stableId: string | undefined;
  try {
    const parts = tokens.accessToken.split(".");
    if (parts.length === 3) {
      const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
        sub?: string;
        user_id?: string;
        uid?: string;
      };
      stableId = claims.sub ?? claims.user_id ?? claims.uid;
    }
  } catch {
    // Non-JWT fallback below
  }
  const source = stableId || tokens.refreshToken || tokens.accessToken;
  return crypto
    .createHmac("sha256", config.sessionSecret)
    .update(source)
    .digest("hex")
    .slice(0, 24);
}
