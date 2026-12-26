/**
 * @module
 * Locks and opens the envelopes of the Passwords page. It runs only in the sealed frame, which the
 * master password, the keys and the opened logins never leave. The primitives come from
 * `@noble`: the Web Crypto API is missing where Trilium is served over HTTP.
 */
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import type { PasswordItem, PasswordKdf, SealedEntry, SealedKey } from "@triliumnext/commons/src/lib/passwords.js";

/** A saved login. */
export interface Login {
    title: string;
    url: string;
    username: string;
    password: string;
    notes: string;
    /** ISO dates. */
    created: string;
    modified: string;
}

/** The cost of a new key: 64 MiB and three passes, about a second in JavaScript. */
export const KDF_COST = { m: 65536, t: 3, p: 1 };

/** What a stored key can ask for. The envelope comes from the server, which must not pick a weak or endless cost. */
const KDF_LIMITS = { m: [ 19456, 262144 ], t: [ 2, 10 ], p: [ 1, 4 ] } as const;

const ID_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** The keys that the master password opened, by ID. */
export type Keys = Map<string, Uint8Array>;

/** Makes a new random key, and its envelope under the master password. */
export async function createKey(masterPassword: string) {
    const keyId = randomText(22, ID_CHARS);
    const key = randomBytes(32);
    return { keyId, key, item: await sealKey(keyId, key, masterPassword) };
}

/** Locks a key with a master password. A new salt is taken each time. */
export async function sealKey(keyId: string, key: Uint8Array, masterPassword: string, cost = KDF_COST): Promise<PasswordItem> {
    const kdf: PasswordKdf = { name: "argon2id", ...cost, salt: toBase64(randomBytes(16)) };
    const nonce = randomBytes(24);
    const derived = await derive(masterPassword, kdf);
    const data = xchacha20poly1305(derived, nonce, getKeyContext(keyId, kdf)).encrypt(key);
    derived.fill(0);
    return {
        id: `_passwordKey_${keyId}`,
        sealed: { v: 1, kind: "key", keyId, kdf, nonce: toBase64(nonce), data: toBase64(data) }
    };
}

/** Opens a key, or returns `undefined` when the master password is wrong or the envelope was changed. */
export async function openKey(sealed: SealedKey, masterPassword: string) {
    const { kdf, keyId } = sealed;
    for (const name of [ "m", "t", "p" ] as const) {
        const [ least, most ] = KDF_LIMITS[name];
        if (kdf[name] < least || kdf[name] > most) return undefined;
    }
    const derived = await derive(masterPassword, kdf);
    try {
        return xchacha20poly1305(derived, fromBase64(sealed.nonce), getKeyContext(keyId, kdf)).decrypt(fromBase64(sealed.data));
    } catch {
        return undefined;
    } finally {
        derived.fill(0);
    }
}

export function createEntryId() {
    return `_password_${randomText(22, ID_CHARS)}`;
}

/** Locks a login. The envelope is bound to its ID, so it cannot be passed off as another one. */
export function sealLogin(id: string, login: Login, keyId: string, key: Uint8Array): PasswordItem {
    const nonce = randomBytes(24);
    // The length of a password must not show in the length of the envelope.
    const text = JSON.stringify(login);
    const plain = encode(text.padEnd(Math.ceil(text.length / 256) * 256));
    const data = xchacha20poly1305(key, nonce, getEntryContext(id, keyId)).encrypt(plain);
    plain.fill(0);
    return { id, sealed: { v: 1, kind: "entry", keyId, nonce: toBase64(nonce), data: toBase64(data) } };
}

/** Opens a login, or returns `undefined` without its key or when the envelope was changed. */
export function openLogin(id: string, sealed: SealedEntry, keys: Keys): Login | undefined {
    const key = keys.get(sealed.keyId);
    if (!key) return undefined;
    try {
        const plain = xchacha20poly1305(key, fromBase64(sealed.nonce), getEntryContext(id, sealed.keyId))
            .decrypt(fromBase64(sealed.data));
        return JSON.parse(new TextDecoder().decode(plain)) as Login;
    } catch {
        return undefined;
    }
}

const GENERATED_SETS = [
    "ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "!@#$%&*-_=+?"
];

/** A random password with at least one letter of each case, one digit and one symbol. */
export function generatePassword(length = 20) {
    for (;;) {
        const password = randomText(length, GENERATED_SETS.join(""));
        if (GENERATED_SETS.every((set) => [ ...password ].some((char) => set.includes(char)))) return password;
    }
}

function randomText(length: number, chars: string) {
    // Bytes past the last whole multiple are skipped, so that every character is as likely.
    const limit = 256 - (256 % chars.length);
    let text = "";
    while (text.length < length) {
        for (const byte of randomBytes(length)) {
            if (byte < limit && text.length < length) text += chars[byte % chars.length];
        }
    }
    return text;
}

function derive(masterPassword: string, { m, t, p, salt }: PasswordKdf) {
    return argon2idAsync(encode(masterPassword.normalize("NFKC")), fromBase64(salt), { m, t, p, dkLen: 32 });
}

function getKeyContext(keyId: string, { name, m, t, p, salt }: PasswordKdf) {
    return encode([ "trilium-passwords", 1, "key", keyId, name, m, t, p, salt ].join("|"));
}

function getEntryContext(id: string, keyId: string) {
    return encode([ "trilium-passwords", 1, "entry", keyId, id ].join("|"));
}

function randomBytes(length: number) {
    return crypto.getRandomValues(new Uint8Array(length));
}

function encode(text: string) {
    return new TextEncoder().encode(text);
}

function toBase64(bytes: Uint8Array) {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
}

function fromBase64(text: string) {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}
