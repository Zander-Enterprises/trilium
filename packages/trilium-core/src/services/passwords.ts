import {
    isPasswordItemId, isSealedPassword, type PasswordItem, PASSWORDS_NOTE_ID, type SealedPassword
} from "@triliumnext/commons/src/lib/passwords.js";

import becca from "../becca/becca.js";
import { NotFoundError, ValidationError } from "../errors.js";
import noteService from "./notes.js";

/** The most envelopes that one request stores, enough for an import. */
const MAX_ITEMS = 10_000;

/** The envelopes of the Passwords page. This service never sees what is in them. */
export function getPasswordItems(): PasswordItem[] {
    const items: PasswordItem[] = [];
    for (const { noteId: id, sealed } of readStored()) {
        if (sealed && isPasswordItemId(id, sealed.kind)) items.push({ id, sealed });
    }
    return items;
}

/** Stores envelopes, each in a note of its own, so that two devices can change different ones. */
export function savePasswordItems(items: unknown) {
    if (!Array.isArray(items) || items.length > MAX_ITEMS) throw new ValidationError("Expected a list of items.");
    const checked = items.map((item: Partial<PasswordItem> | null) => {
        const { id, sealed } = item ?? {};
        if (!isSealedPassword(sealed) || !isPasswordItemId(id, sealed.kind)) {
            throw new ValidationError("An item is not an encrypted password.");
        }
        return { id, sealed };
    });

    for (const { id, sealed } of checked) {
        const content = JSON.stringify(pickFields(sealed));
        const note = becca.getNote(id);
        if (note) {
            note.setContent(content);
            // A deletion on another device covers the note and its branch, and the later date wins
            // for each. Without its branch, a note that was changed later has no place in the tree.
            for (const branch of note.getParentBranches()) branch.save();
        } else {
            noteService.createNewNote({
                noteId: id, parentNoteId: PASSWORDS_NOTE_ID, title: "Password", type: "code",
                mime: "application/json", content
            });
        }
    }
}

export function deletePasswordItem(id: string) {
    const note = isPasswordItemId(id, "entry") ? becca.getNote(id) : null;
    if (!note) throw new NotFoundError("There is no such password.");
    note.deleteNote();
}

/** Deletes every envelope and key, for someone who no longer knows the master password. */
export function deleteAllPasswords() {
    for (const { noteId } of readStored()) becca.getNoteOrThrow(noteId).deleteNote();
}

function readStored() {
    return becca.getNoteOrThrow(PASSWORDS_NOTE_ID).getChildNotes().map((note) => {
        const sealed = note.getJsonContentSafely() as unknown;
        return { noteId: note.noteId, sealed: isSealedPassword(sealed) ? sealed : undefined };
    });
}

/** Leaves out fields that an envelope does not have, so nothing readable is stored beside it. */
function pickFields(sealed: SealedPassword): SealedPassword {
    const { v, keyId, nonce, data } = sealed;
    if (sealed.kind === "entry") return { v, kind: "entry", keyId, nonce, data };
    const { name, m, t, p, salt } = sealed.kdf;
    return { v, kind: "key", keyId, kdf: { name, m, t, p, salt }, nonce, data };
}
