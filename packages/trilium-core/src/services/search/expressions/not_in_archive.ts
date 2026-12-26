import becca from "../../../becca/becca.js";
import type BNote from "../../../becca/entities/bnote.js";
import NoteSet from "../note_set.js";
import type SearchContext from "../search_context.js";
import Expression from "./expression.js";

/**
 * Leaves out the notes of the Archive: the archived ones, and the ones that have no path to the root
 * without an archived note on it. A search below a note of the Archive looks inside it, so there only
 * the notes that are archived themselves are left out.
 */
export default class NotInArchiveExp extends Expression {
    execute(inputNoteSet: NoteSet, executionContext: {}, searchContext: SearchContext) {
        const known = new Map<string, boolean>();
        const ancestor = searchContext.ancestorNoteId
            ? becca.notes[searchContext.ancestorNoteId] : undefined;
        const searchesArchive = !!ancestor && isInArchive(ancestor, known);

        const resultNoteSet = new NoteSet();
        for (const note of inputNoteSet.notes) {
            if (!(searchesArchive ? note.isArchived : isInArchive(note, known))) {
                resultNoteSet.add(note);
            }
        }
        return resultNoteSet;
    }
}

function isInArchive(note: BNote, known: Map<string, boolean>): boolean {
    let result = known.get(note.noteId);
    if (result === undefined) {
        // Ends the walk if the tree has a cycle.
        known.set(note.noteId, false);
        const parents = note.getParentNotes();
        result = note.isArchived
            || (parents.length > 0 && parents.every((parent) => isInArchive(parent, known)));
        known.set(note.noteId, result);
    }
    return result;
}
