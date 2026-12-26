import { afterEach, describe, expect, it, vi } from "vitest";

import { buildNote } from "../test/easy-froca";
import {
    archiveNotes, findArchivedOnPath, isInArchive, loadArchivedNotes, restoreNotes
} from "./archive";
import attributes from "./attributes";
import froca from "./froca";
import toast from "./toast";

afterEach(() => vi.restoreAllMocks());

describe("archive", () => {
    it("archives what is not archived yet, leaves built-in notes alone and offers an undo", async () => {
        const add = vi.spyOn(attributes, "addLabel").mockResolvedValue(undefined as never);
        const show = vi.spyOn(toast, "showPersistent").mockReturnValue(undefined);
        const note = buildNote({ id: "plain", title: "Plain" });
        const old = buildNote({ id: "old", title: "Old", "#archived": "" });
        const builtIn = buildNote({ id: "_builtIn", title: "Built in" });

        await archiveNotes([ note, old, builtIn ]);
        expect(add.mock.calls).toEqual([ [ "plain", "archived" ] ]);
        expect(show.mock.calls[0][0].buttons).toHaveLength(1);

        add.mockClear();
        show.mockClear();
        await archiveNotes([ old, builtIn ]);
        expect(add).not.toHaveBeenCalled();
        expect(show).not.toHaveBeenCalled();
    });

    it("restores only a note that was archived itself", async () => {
        const remove = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(true);
        const child = buildNote({ id: "inside", title: "Inside" });
        const parent = buildNote({ id: "outer", title: "Outer", "#archived": "" });
        expect(isInArchive(child)).toBe(false);
        await restoreNotes([ child, parent ]);
        expect(remove.mock.calls).toEqual([ [ parent, "archived" ] ]);
        expect(findArchivedOnPath("root/outer/inside")).toBe(parent);
        expect(findArchivedOnPath("root/inside")).toBeNull();
        expect(findArchivedOnPath("")).toBeNull();
    });

    it("lists the notes archived themselves, by title", async () => {
        const root = buildNote({
            id: "root", title: "root", children: [
                { id: "b", title: "B", "#archived": "" }, { id: "a", title: "A", "#archived": "" },
                { id: "c", title: "C" }
            ]
        });
        expect(root).toBeTruthy();
        vi.spyOn(froca, "searchInSubtree")
            .mockResolvedValue({ searchResultNoteIds: [ "b", "a", "c" ] } as never);
        expect((await loadArchivedNotes()).map(({ noteId }) => noteId)).toEqual([ "a", "b" ]);
    });
});
