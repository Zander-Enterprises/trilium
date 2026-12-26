import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import note_create from "../../services/note_create";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import Folder from "./Folder";
import type { TypeWidgetProps } from "./type_widget";

vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../react/NoteLink", () => ({
    default: ({ notePath }: { notePath: string }) => <a>{notePath}</a>
}));

afterEach(() => vi.restoreAllMocks());

describe("Folder", () => {
    async function open(folder: Parameters<typeof buildNote>[0]) {
        const note = buildNote({ ...folder, type: "folder" });
        let container: HTMLElement | undefined;
        await act(async () => {
            container = renderInto(<Folder {...{ note } as TypeWidgetProps} />);
        });
        if (!container) throw new Error("expected the folder to render");
        await vi.waitFor(() => expect(container?.childElementCount).toBeGreaterThan(0));
        return container;
    }

    it("lists what it holds in order, without the archived notes", async () => {
        const container = await open({
            id: "box", title: "Box", children: [
                { id: "one", title: "One" }, { id: "gone", title: "Gone", "#archived": "" },
                { id: "two", title: "Two", type: "canvas" }
            ]
        });
        expect([ ...container.querySelectorAll("li a") ].map((link) => link.textContent))
            .toEqual([ "box/one", "box/two" ]);
        expect(container.querySelectorAll(".folder-type")[1].textContent).toBe("note_types.canvas");
    });

    it("offers to add a note to an empty folder", async () => {
        const create = vi.spyOn(note_create, "createNoteWithTypePrompt").mockResolvedValue(undefined);
        const container = await open({ id: "hollow", title: "Hollow" });
        expect(container.textContent).toContain("folder.empty");
        container.querySelector("button")?.click();
        expect(create).toHaveBeenCalledWith("hollow");
    });
});
