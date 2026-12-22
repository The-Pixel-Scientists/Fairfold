// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How everything on a phone is sealed (ADR 0080). One random key seals the
// records and photos with AES-GCM. That key is kept only wrapped twice:
// first under a key made from the member's passcode, then under a key the
// browser holds and will not export. Unwrapped, it is in memory alone.

/** OWASP's figure for PBKDF2 with HMAC-SHA-256. */
export const ROUNDS = 600_000;

const IV_BYTES = 12;

/** The wrapped key and what is needed to unwrap it with the passcode. Nothing here opens it alone. */
export interface VaultParts {
  readonly salt: Uint8Array<ArrayBuffer>;
  readonly rounds: number;
  readonly wrapped: Sealed;
  readonly deviceKey: CryptoKey;
}

export interface Sealed {
  readonly iv: Uint8Array<ArrayBuffer>;
  readonly data: ArrayBuffer;
}

export interface Vault {
  /** `about` names what is sealed, so one sealed thing cannot stand in for another. */
  seal(about: string, bytes: Uint8Array<ArrayBuffer>): Promise<Sealed>;
  open(about: string, sealed: Sealed): Promise<Uint8Array<ArrayBuffer>>;
}

const text = new TextEncoder();

const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));

async function encrypt(key: CryptoKey, about: string, bytes: Uint8Array<ArrayBuffer>) {
  const iv = random(IV_BYTES);
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: text.encode(about) },
    key,
    bytes,
  );
  return { iv, data };
}

async function decrypt(key: CryptoKey, about: string, { iv, data }: Sealed) {
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: text.encode(about) },
      key,
      data,
    ),
  );
}

async function passcodeKey(passcode: string, salt: Uint8Array<ArrayBuffer>, rounds: number) {
  // The same passcode typed on another keyboard may be other code points.
  const typed = text.encode(passcode.normalize('NFKC'));
  const base = await crypto.subtle.importKey('raw', typed, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function vaultFor(raw: Uint8Array<ArrayBuffer>): Promise<Vault> {
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  raw.fill(0);
  return {
    seal: (about, bytes) => encrypt(key, about, bytes),
    open: (about, sealed) => decrypt(key, about, sealed),
  };
}

const PASSCODE = 'passcode';
const DEVICE = 'device';

const packed = ({ iv, data }: Sealed) => {
  const bytes = new Uint8Array(iv.length + data.byteLength);
  bytes.set(iv);
  bytes.set(new Uint8Array(data), iv.length);
  return bytes;
};

const unpacked = (bytes: Uint8Array<ArrayBuffer>): Sealed => ({
  iv: bytes.slice(0, IV_BYTES),
  data: bytes.slice(IV_BYTES).buffer,
});

/** A new key for this phone, wrapped under `passcode`. */
export async function createVault(
  passcode: string,
  rounds = ROUNDS,
): Promise<{ parts: VaultParts; vault: Vault }> {
  const raw = random(32);
  const salt = random(16);
  const deviceKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const inner = await encrypt(await passcodeKey(passcode, salt, rounds), PASSCODE, raw);
  const wrapped = await encrypt(deviceKey, DEVICE, packed(inner));
  return { parts: { salt, rounds, wrapped, deviceKey }, vault: await vaultFor(raw) };
}

/** The vault, or null when the passcode is wrong. */
export async function openVault(passcode: string, parts: VaultParts): Promise<Vault | null> {
  const inner = unpacked(await decrypt(parts.deviceKey, DEVICE, parts.wrapped));
  try {
    const key = await passcodeKey(passcode, parts.salt, parts.rounds);
    return await vaultFor(await decrypt(key, PASSCODE, inner));
  } catch {
    return null;
  }
}

/** At least 8 characters and not only digits, or what to change. */
export function passcodeProblem(passcode: string): string | null {
  if (Array.from(passcode.normalize('NFKC')).length < 8) return 'Use at least 8 characters.';
  if (/^[\p{Nd}\s]+$/u.test(passcode)) return 'Use some letters as well as numbers.';
  return null;
}
