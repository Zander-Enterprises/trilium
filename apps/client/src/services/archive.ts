import type FNote from "../entities/fnote.js";
import attributes from "./attributes.js";
import froca from "./froca.js";
import { t } from "./i18n.js";
import { setArchivedOnNotes } from "./note_set.js";
import toast from "./toast.js";

/**
 * Moves notes to the Archive: they leave the note tree and the search, with everything below them,
 * and keep their place for a later restore. The message that confirms it offers an undo.
 */
export async function archiveNotes(notes: FNote[]) {
    const archived = notes.filter((note) => canArchive(note) && !note.isArchived);
    if (archived.length === 0) return;
    await setArchivedOnNotes(archived, true);
    toast.showPersistent({
        id: "notes-archived",
        icon: "bx bx-archive",
        message: archived.length === 1
            ? t("archive.archived_note", { title: archived[0].title })
            : t("archive.archived_notes", { count: archived.length }),
        timeout: 8_000,
        buttons: [ {
            text: t("archive.undo"),
            onClick: ({ dismissToast }) => {
                dismissToast();
                void restoreNotes(archived);
            }
        } ]
    });
}

/** Puts notes back where they were before they were archived. */
export async function restoreNotes(notes: FNote[]) {
    await Promise.all(notes.filter(isInArchive)
        .map((note) => attributes.removeOwnedLabelByName(note, "archived")));
}

/** Whether the note itself was archived, rather than a note above it. */
export function isInArchive(note: FNote) {
    return note.hasOwnedLabel("archived");
}

/** The archived note that a note path leads to or through, the nearest one first. */
export function findArchivedOnPath(notePath: string | null | undefined) {
    for (const noteId of (notePath ?? "").split("/").reverse()) {
        const note = noteId ? froca.getNoteFromCache(noteId) : null;
        if (note && isInArchive(note)) return note;
    }
    return null;
}

/** The built-in notes, whose IDs start with `_`, have no place in the Archive. */
export function canArchive(note: FNote) {
    return note.noteId !== "root" && !note.noteId.startsWith("_");
}

/** The notes that were archived themselves, by title. */
export async function loadArchivedNotes(): Promise<FNote[]> {
    const { searchResultNoteIds } = await froca.searchInSubtree("#archived", "root", true);
    const notes = await froca.getNotes(searchResultNoteIds, true);
    return notes
        .filter((note) => isInArchive(note) && canArchive(note) && !note.isHiddenCompletely())
        .sort((a, b) => a.title.localeCompare(b.title));
}
