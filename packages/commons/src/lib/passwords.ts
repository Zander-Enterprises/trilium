/**
 * @module
 * The stored form of the Passwords page. Everything that a person typed is inside `data`, which only
 * the frame of the page can open (`apps/client/src/passwords/frame/`). The server, the sync and the
 * backups hold these envelopes and no key.
 */

/** How the key that locks `data` is derived from the master password. */
export interface PasswordKdf {
    name: "argon2id";
    /** Memory in KiB. */
    m: number;
    /** Passes over the memory. */
    t: number;
    p: number;
    /** Base64. */
    salt: string;
}

/** A random key, locked with the master password. */
export interface SealedKey {
    v: 1;
    kind: "key";
    keyId: string;
    kdf: PasswordKdf;
    /** Base64, as `data`. */
    nonce: string;
    data: string;
}

/** One saved login, locked with the key `keyId`. */
export interface SealedEntry {
    v: 1;
    kind: "entry";
    keyId: string;
    nonce: string;
    data: string;
}

export type SealedPassword = SealedKey | SealedEntry;

/** An envelope with the ID of the note that stores it. */
export interface PasswordItem {
    id: string;
    sealed: SealedPassword;
}

/** The hidden note that shows the page and holds one child note for each envelope. */
export const PASSWORDS_NOTE_ID = "_passwords";

const ITEM_ID = /^_password(Key)?_[A-Za-z0-9]{22}$/;
const KEY_ID = /^[A-Za-z0-9]{22}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** The longest `data` of an envelope, in characters. */
export const MAX_SEALED_LENGTH = 100_000;

/** Whether `id` names an envelope of the given kind. */
export function isPasswordItemId(id: unknown, kind: SealedPassword["kind"]): id is string {
    return typeof id === "string" && ITEM_ID.test(id) && id.startsWith("_passwordKey_") === (kind === "key");
}

/** Whether `value` has the shape of an envelope. It says nothing about whether it can be opened. */
export function isSealedPassword(value: unknown): value is SealedPassword {
    if (typeof value !== "object" || value === null) return false;
    const { v, kind, keyId, nonce, data, kdf } = value as Record<string, unknown>;
    if (v !== 1 || !matches(keyId, KEY_ID) || !matches(nonce, BASE64) || !matches(data, BASE64)) return false;
    if (kind === "entry") return true;
    if (kind !== "key" || typeof kdf !== "object" || kdf === null) return false;
    const { name, m, t, p, salt } = kdf as Record<string, unknown>;
    return name === "argon2id" && [ m, t, p ].every(Number.isInteger) && matches(salt, BASE64);
}

function matches(value: unknown, pattern: RegExp) {
    return typeof value === "string" && value.length <= MAX_SEALED_LENGTH && pattern.test(value);
}
