import { Password } from "@convex-dev/auth/providers/Password";
import { constantTimeEqual } from "@oslojs/crypto/subtle";

const PBKDF2_PREFIX = "pbkdf2-sha512$";
// OWASP 2023+ recommends 210,000 iterations for PBKDF2-HMAC-SHA512.
// Runs in native Web Crypto without V8 heap pressure, staying far below
// Convex's 1-second mutation CPU limit.
const PBKDF2_ITERATIONS = 210_000;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 2_000_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function fromHex(hex: string): Uint8Array | null {
  if (!hex.length || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex))
    return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

async function derivePbkdf2(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-512", salt, iterations },
    key,
    HASH_BITS,
  );
  return new Uint8Array(bits);
}

export function isPbkdf2Hash(hash: string): boolean {
  return hash.startsWith(PBKDF2_PREFIX);
}

export async function hashPasswordPbkdf2(password: string): Promise<string> {
  const salt = new Uint8Array(new ArrayBuffer(SALT_BYTES));
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(derived)}`;
}

/**
 * Verifies native PBKDF2 hashes inside Convex Auth's store mutation.
 * Non-PBKDF2 legacy Scrypt hashes return false immediately here so a
 * 1-second mutation never executes pure-JS Scrypt; legacy hashes are
 * verified in the signIn action and upgraded to PBKDF2 on success.
 */
export async function verifyPasswordPbkdf2(
  password: string,
  hash: string,
): Promise<boolean> {
  if (!isPbkdf2Hash(hash)) return false;
  const parts = hash.split("$");
  if (parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  if (
    !Number.isSafeInteger(iterations) ||
    iterations < MIN_ITERATIONS ||
    iterations > MAX_ITERATIONS
  )
    return false;
  const saltBytes = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (
    !saltBytes ||
    !expected ||
    saltBytes.length !== SALT_BYTES ||
    expected.length !== HASH_BITS / 8
  )
    return false;
  const salt = new Uint8Array(new ArrayBuffer(saltBytes.length));
  salt.set(saltBytes);
  const actual = await derivePbkdf2(password, salt, iterations);
  return constantTimeEqual(actual, expected);
}

type PasswordCrypto = {
  hashSecret: (password: string) => Promise<string>;
  verifySecret: (password: string, hash: string) => Promise<boolean>;
};

const defaultPasswordConfig = Password() as {
  crypto?: PasswordCrypto;
  options?: { crypto?: PasswordCrypto };
};
const legacyVerifier =
  defaultPasswordConfig.crypto?.verifySecret ??
  defaultPasswordConfig.options?.crypto?.verifySecret;

/**
 * Verifies legacy Lucia Scrypt hashes from accounts created before PBKDF2.
 * Call only from an action (never a 1-second mutation).
 */
export async function verifyLegacyScrypt(
  password: string,
  hash: string,
): Promise<boolean> {
  if (!legacyVerifier) return false;
  return await legacyVerifier(password, hash);
}
