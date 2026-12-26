import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as archive from "../../../services/archive";
import branches from "../../../services/branches";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import ArchivePage from "./index";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../react/NoteLink", () => ({
    default: ({ notePath }: { notePath: string }) => <a>{notePath}</a>
}));

afterEach(() => vi.restoreAllMocks());

describe("ArchivePage", () => {
    async function open(notes: ReturnType<typeof buildNote>[]) {
        vi.spyOn(archive, "loadArchivedNotes").mockResolvedValue(notes);
        let container: HTMLElement | undefined;
        await act(async () => {
            container = renderInto(<ArchivePage />);
        });
        if (!container) throw new Error("expected the page to render");
        return container;
    }

    it("lists the archived notes, to restore, delete or filter", async () => {
        const restore = vi.spyOn(archive, "restoreNotes").mockResolvedValue(undefined);
        const remove = vi.spyOn(branches, "deleteNotes").mockResolvedValue(true);
        const notes = [ "Alpha", "Beta" ].map((title) => buildNote({ title, "#archived": "" }));
        const container = await open(notes);
        expect(container.querySelectorAll("li")).toHaveLength(2);

        const [ restoreButton, deleteButton ] = container.querySelectorAll("li")[1]
            .querySelectorAll("button");
        restoreButton.click();
        expect(restore).toHaveBeenCalledWith([ notes[1] ]);
        deleteButton.click();
        expect(remove).toHaveBeenCalledWith(notes[1].getParentBranchIds(), true, false);

        const input = container.querySelector("input");
        if (!input) throw new Error("expected the search field");
        await act(async () => {
            input.value = "alp";
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(container.querySelectorAll("li")).toHaveLength(1);
    });

    it("tells that the Archive is empty", async () => {
        const container = await open([]);
        expect(container.textContent).toContain("archive.empty");
        expect(container.querySelector("input")).toBeNull();
    });
});
