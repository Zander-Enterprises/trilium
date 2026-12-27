import { describe, expect, it } from "vitest";

import { changesPasswords } from "./index";

describe("changesPasswords", () => {
    it("finds a changed, moved or erased envelope, also one that froca has not loaded", () => {
        const id = `_password_${"a".repeat(22)}`;
        const other = { entityName: "notes", entityId: "root" };
        for (const change of [
            { entityName: "notes", entityId: id },
            { entityName: "notes", entityId: `_passwordKey_${"k".repeat(22)}` },
            { entityName: "branches", entityId: `_passwords_${id}` }
        ]) {
            expect(changesPasswords([ other, change ])).toBe(true);
        }
        expect(changesPasswords([
            other, { entityName: "notes", entityId: "_passwords" },
            { entityName: "branches", entityId: "root_abc" }, { entityName: "blobs", entityId: id }
        ])).toBe(false);
    });
});
