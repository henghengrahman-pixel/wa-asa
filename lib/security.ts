import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
const derive = promisify(scrypt);

export async function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  const key = await derive(password, salt, 64) as Buffer;
  return salt + ":" + key.toString("hex");
}

export async function verifyPassword(password: string, stored?: string) {
  const fallback = "0".repeat(32) + ":" + "0".repeat(128);
  const expected = stored ?? fallback;
  const actual = await hashPassword(password, expected.split(":")[0]);
  return timingSafeEqual(Buffer.from(actual), Buffer.from(expected)) && Boolean(stored);
}

export function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
