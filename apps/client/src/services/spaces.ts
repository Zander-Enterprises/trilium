import type FNote from "../entities/fnote.js";
import { t } from "./i18n.js";
import noteCreateService from "./note_create.js";
import { canBecomeFolder, convertNotes } from "./note_types.js";
import server from "./server.js";

/** Creates a space at the end of the top level, unfolded so that it shows what is put into it. */
export async function createSpace() {
    const { branch } = await noteCreateService.createNote("root", { type: "space", mime: "", title: t("space.new") });
    if (!branch) return;
    branch.isExpanded = true;
    await server.put(`branches/${branch.branchId}/expanded/1`);
}

/** Whether the note can become a space: it is at the top level only, and holds just notes. */
export function canBecomeSpace(note: FNote) {
    return note.type !== "space"
        && (note.type === "folder" || canBecomeFolder(note))
        && note.getParentNoteIds().includes("root")
        && note.getParentNoteIds().every((noteId) => [ "root", "_lbBookmarks" ].includes(noteId));
}

export function convertToSpaces(notes: FNote[]) {
    return convertNotes(notes, "space");
}
