import { afterEach, describe, expect, it, vi } from "vitest";

import { buildNote } from "../test/easy-froca";
import froca from "./froca";
import noteCreateService from "./note_create";
import server from "./server";
import { canBecomeSpace, convertToSpaces, createSpace } from "./spaces";

afterEach(() => vi.restoreAllMocks());

describe("spaces", () => {
    it("creates a space at the top level, unfolded", async () => {
        buildNote({ id: "root", title: "root", children: [ { id: "studies", title: "Studies", type: "space" } ] });
        const branch = froca.getBranches(froca.notes["root"].getChildBranches().map((b) => b.branchId))[0];
        const create = vi.spyOn(noteCreateService, "createNote")
            .mockResolvedValue({ note: froca.notes["studies"], branch });
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);

        await createSpace();
        expect(create).toHaveBeenCalledWith("root", expect.objectContaining({ type: "space" }));
        expect(branch.isExpanded).toBe(true);
        expect(put).toHaveBeenCalledExactlyOnceWith(`branches/${branch.branchId}/expanded/1`);
    });

    it("turns only what is at the top level into a space", async () => {
        buildNote({ id: "root", title: "root", children: [
            { id: "top", title: "Top", type: "folder", children: [ { id: "inner", title: "Inner", type: "folder" } ] },
            { id: "sheet", title: "Sheet", type: "spreadsheet" },
            { id: "already", title: "Already", type: "space" }
        ] });
        const answers = [ "top", "inner", "sheet", "already" ].map((id) => canBecomeSpace(froca.notes[id]));
        expect(answers).toEqual([ true, false, false, false ]);

        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        await convertToSpaces([ froca.notes["top"] ]);
        expect(put).toHaveBeenCalledExactlyOnceWith("notes/top/type", { type: "space", mime: "" });
    });
});
