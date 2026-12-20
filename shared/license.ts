import type { ModuleId } from "./modules";

export type LicenseKind = "trial" | "subscription" | "lifetime";

export interface LicensePayload {
  /** Format version of the payload. */
  v: 1;
  licenseId: string;
  customer: string;
  productId: string;
  modules: ModuleId[];
  kind: LicenseKind;
  issuedAt: string;
  /** null for lifetime licenses. */
  expiresAt: string | null;
  /** Lifetime licenses include updates released before this date. */
  updatesUntil: string | null;
  maxUsers: number;
  /** Optional machine binding (see machineId()). */
  machineId: string | null;
}

export interface SignedLicense {
  payload: LicensePayload;
  /** Base64 Ed25519 signature of canonicalJson(payload). */
  signature: string;
}

export type LicenseStatus = "active" | "trial" | "expired" | "invalid" | "missing";

export interface LicenseState {
  status: LicenseStatus;
  kind: LicenseKind | null;
  customer: string | null;
  licenseId: string | null;
  modules: ModuleId[];
  expiresAt: string | null;
  daysLeft: number | null;
  maxUsers: number;
  readOnly: boolean;
  machineId: string;
  reason?: string;
}

/** Deterministic JSON: sorted keys, no whitespace. Signatures are computed over it. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export const TRIAL_DAYS = 30;

/**
 * Compact license key for copy/paste: "SLV1-" + base64url(JSON of the signed license).
 * The signature still covers canonicalJson(payload), so the encoding changes nothing
 * to what is verified.
 */
export const LICENSE_KEY_PREFIX = "SLV1-";

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64: string): string {
  const norm = b64.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(norm + "=".repeat((4 - (norm.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encodeLicenseKey(signed: SignedLicense): string {
  return LICENSE_KEY_PREFIX + toBase64Url(JSON.stringify(signed));
}

/** Accepts a license key (SLV1-…) or the JSON of a .lic file. Throws on anything else. */
export function parseLicenseText(text: string): SignedLicense {
  const raw = text.trim();
  const compact = raw.replace(/\s+/g, "");
  if (compact.toUpperCase().startsWith(LICENSE_KEY_PREFIX)) return JSON.parse(fromBase64Url(compact.slice(LICENSE_KEY_PREFIX.length))) as SignedLicense;
  return JSON.parse(raw) as SignedLicense;
}
