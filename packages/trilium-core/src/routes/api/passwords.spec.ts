import type { PasswordItem, SealedEntry, SealedKey } from "@triliumnext/commons/src/lib/passwords.js";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import becca from "../../becca/becca";
import { getContext } from "../../services/context";
import hiddenSubtreeService from "../../services/hidden_subtree";
import { isExcludedFromLlm } from "../../services/llm/tools/helpers";
import { getSql } from "../../services/sql/index";
import { CoreApiTester } from "../../test/api_tester";

let api: CoreApiTester;

const keyId = "k".repeat(22);
const id = (char: string) => `_password_${char.repeat(22)}`;
const entry = (data: string): SealedEntry => ({ v: 1, kind: "entry", keyId, nonce: "bm9uY2U=", data });
const key: SealedKey = {
    v: 1, kind: "key", keyId, nonce: "bm9uY2U=", data: "a2V5",
    kdf: { name: "argon2id", m: 65536, t: 3, p: 1, salt: "c2FsdA==" }
};
const put = (items: unknown) => api.put("/api/passwords", { body: { items } });
const list = async () => (await api.get<{ items: PasswordItem[] }>("/api/passwords")).body.items;

describe("Passwords API", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
        getContext().init(() => hiddenSubtreeService.checkHiddenSubtree());
    });

    afterEach(async () => {
        await api.delete("/api/passwords");
    });

    it("stores each envelope in a note of its own, updates it and deletes it", async () => {
        const items = [ { id: `_passwordKey_${keyId}`, sealed: key }, { id: id("a"), sealed: entry("YQ==") } ];
        expect((await put(items)).status).toBe(204);
        expect(await list()).toEqual(items);

        await put([ { id: id("a"), sealed: entry("Yg==") }, { id: id("b"), sealed: entry("Yw==") } ]);
        expect((await list()).map(({ sealed }) => sealed.data).sort()).toEqual([ "Yg==", "Yw==", "a2V5" ]);

        const note = becca.getNoteOrThrow(id("a"));
        expect(note.title).toBe("Password");
        expect(note.getParentNotes().map(({ noteId }) => noteId)).toEqual([ "_passwords" ]);
        expect(isExcludedFromLlm(note)).toBe(true);
        expect(note.isLabelTruthy("disableVersioning")).toBe(true);

        expect((await api.delete(`/api/passwords/${id("a")}`)).status).toBe(204);
        expect(await list()).toHaveLength(2);
        expect((await api.delete("/api/passwords/root")).status).toBe(404);
        expect((await api.delete(`/api/passwords/_passwordKey_${keyId}`)).status).toBe(404);
    });

    it("dates the branch of a changed entry too, so a later edit outlives a deletion elsewhere", async () => {
        await put([ { id: id("a"), sealed: entry("YQ==") } ]);
        const branchId = `_passwords_${id("a")}`;
        const old = "2020-01-01 00:00:00.000Z";
        getSql().execute(
            "UPDATE entity_changes SET utcDateChanged = ? WHERE entityId IN (?, ?)", [ old, id("a"), branchId ]);

        await put([ { id: id("a"), sealed: entry("Yg==") } ]);
        for (const [ entityName, entityId ] of [ [ "notes", id("a") ], [ "branches", branchId ] ]) {
            const changed = getSql().getValue<string>(
                "SELECT utcDateChanged FROM entity_changes WHERE entityName = ? AND entityId = ?",
                [ entityName, entityId ]);
            expect(changed > old, entityName).toBe(true);
        }
        expect(becca.getNoteOrThrow(id("a")).getParentBranches()).toHaveLength(1);
    });

    it("refuses anything but an envelope, and drops readable fields beside it", async () => {
        for (const item of [
            null, { id: "root", sealed: entry("YQ==") }, { id: id("a"), sealed: key },
            { id: id("a"), sealed: { password: "readable" } }, { id: id("a"), sealed: entry("not base64!") }
        ]) {
            expect((await put([ { id: id("c"), sealed: entry("YQ==") }, item ])).status).toBe(400);
        }
        expect((await put("text")).status).toBe(400);
        expect(await list()).toEqual([]);

        await put([ { id: id("a"), sealed: { ...entry("YQ=="), password: "readable" } } ]);
        expect(String(becca.getNoteOrThrow(id("a")).getContent())).not.toContain("readable");
    });
});
