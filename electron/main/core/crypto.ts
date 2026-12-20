import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual, verify, createPublicKey } from "node:crypto";
import os from "node:os";

const SCRYPT = { N: 1 << 15, r: 8, p: 1, keyLen: 64, maxmem: 128 * 1024 * 1024 };

function scryptAsync(password: string, salt: Buffer, N: number, r: number, p: number, keyLen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, keyLen, { N, r, p, maxmem: SCRYPT.maxmem }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

/** Password hash: `scrypt$N$r$p$saltB64$hashB64`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p, SCRYPT.keyLen);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, "base64");
  const key = await scryptAsync(password, Buffer.from(saltB64, "base64"), Number(n), Number(r), Number(p), expected.length);
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export function newId(): string {
  return randomUUID();
}

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Stable identifier of this workstation, used for optional license binding.
 * It is a hash, so no hardware detail leaves the machine in clear text.
 */
export function machineId(): string {
  const cpu = os.cpus()[0]?.model ?? "cpu";
  const material = [os.hostname(), os.platform(), os.arch(), cpu, os.userInfo().username].join("|");
  return sha256(material).slice(0, 32).toUpperCase().replace(/(.{8})(?!$)/g, "$1-");
}

export function verifyEd25519(publicKeyPem: string, message: string, signatureB64: string): boolean {
  try {
    const key = createPublicKey(publicKeyPem);
    return verify(null, Buffer.from(message, "utf8"), key, Buffer.from(signatureB64, "base64"));
  } catch {
    return false;
  }
}
