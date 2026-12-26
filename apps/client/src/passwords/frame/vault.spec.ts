import { isPasswordItemId, isSealedPassword, type SealedEntry, type SealedKey } from "@triliumnext/commons/src/lib/passwords.js";
import { describe, expect, it } from "vitest";

import { createEntryId, createKey, generatePassword, type Login, openKey, openLogin, sealKey, sealLogin } from "./vault.js";

const MASTER = "correct horse battery";
const CHEAP = { m: 19456, t: 2, p: 1 };
const login: Login = {
    title: "Example", url: "https://example.com", username: "me@example.com", password: "pässword 🔑",
    notes: "", created: "2026-12-26T00:00:00.000Z", modified: "2026-12-26T00:00:00.000Z"
};

describe("the vault", () => {
    it("opens a key only with its master password, and stores nothing readable", async () => {
        const { keyId, key, item } = await createKey(MASTER);
        const sealed = item.sealed as SealedKey;
        expect(isSealedPassword(sealed) && isPasswordItemId(item.id, "key")).toBe(true);
        expect(sealed.kdf).toMatchObject({ m: 65536, t: 3 });
        expect(await openKey(sealed, MASTER)).toEqual(key);
        expect(await openKey(sealed, `${MASTER} `)).toBeUndefined();

        const id = createEntryId();
        const entry = sealLogin(id, login, keyId, key);
        expect(isSealedPassword(entry.sealed) && isPasswordItemId(id, "entry")).toBe(true);
        expect(openLogin(id, entry.sealed as SealedEntry, new Map([ [ keyId, key ] ]))).toEqual(login);
        const stored = JSON.stringify(entry);
        for (const value of Object.values(login).filter(Boolean)) expect(stored).not.toContain(value);
    });

    it("refuses an envelope that was changed, moved to another ID or weakened", async () => {
        const { keyId, key, item } = await createKey(MASTER);
        const keys = new Map([ [ keyId, key ] ]);
        const id = createEntryId();
        const sealed = sealLogin(id, login, keyId, key).sealed as SealedEntry;
        expect(openLogin(createEntryId(), sealed, keys)).toBeUndefined();
        const flipped = (sealed.data[0] === "A" ? "B" : "A") + sealed.data.slice(1);
        expect(openLogin(id, { ...sealed, data: flipped }, keys)).toBeUndefined();
        expect(openLogin(id, sealed, new Map([ [ keyId, new Uint8Array(32) ] ]))).toBeUndefined();

        const sealedKey = item.sealed as SealedKey;
        for (const cost of [ { m: 8 }, { t: 1 }, { m: 2 ** 30 }, { t: 1000 }, { t: 4 } ]) {
            expect(await openKey({ ...sealedKey, kdf: { ...sealedKey.kdf, ...cost } }, MASTER)).toBeUndefined();
        }
    });

    it("keeps the logins when the master password changes", async () => {
        const { keyId, key } = await createKey(MASTER);
        const changed = (await sealKey(keyId, key, "a new master password", CHEAP)).sealed as SealedKey;
        expect(await openKey(changed, "a new master password")).toEqual(key);
        expect(await openKey(changed, MASTER)).toBeUndefined();
    });

    it("hides the length of a password, and never locks the same login the same way", () => {
        const key = new Uint8Array(32).fill(7);
        const seal = (password: string) => (sealLogin("id", { ...login, password }, "k", key).sealed as SealedEntry).data;
        expect(seal("a").length).toBe(seal("a".repeat(30)).length);
        expect(seal("a")).not.toBe(seal("a"));
    });

    it("generates passwords with every kind of character", () => {
        const made = Array.from({ length: 50 }, () => generatePassword());
        expect(new Set(made).size).toBe(50);
        for (const password of made) {
            expect(password).toHaveLength(20);
            for (const kind of [ /[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z\d]/ ]) expect(password).toMatch(kind);
        }
    });
});
