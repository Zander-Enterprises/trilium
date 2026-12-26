import "./Folder.css";

import { useCallback, useEffect, useState } from "preact/hooks";

import type FNote from "../../entities/fnote";
import { t } from "../../services/i18n";
import note_create from "../../services/note_create";
import { getNoteTypeTitle } from "../../services/note_types";
import Button from "../react/Button";
import { useTriliumEvent } from "../react/hooks/events";
import NoItems from "../react/NoItems";
import NoteLink from "../react/NoteLink";
import type { TypeWidgetProps } from "./type_widget";

/** A folder or a space has no content of its own: it lists what it holds, in the order of the note tree. */
export default function Folder({ note, noteContext }: TypeWidgetProps) {
    const children = useFolderContents(note);
    const folderPath = noteContext?.notePath ?? note.noteId;
    const isSpace = note.type === "space";
    const addButtons = <>
        {isSpace && (
            <Button
                text={t("space.add_folder")}
                icon="bx-folder-plus"
                size="small"
                onClick={() => void note_create.createNote(folderPath, { type: "folder", mime: "", title: t("space.add_folder") })}
            />
        )}
        <Button
            text={t("folder.add")}
            icon="bx-plus"
            size="small"
            onClick={() => void note_create.createNoteWithTypePrompt(folderPath)}
        />
    </>;

    if (!children) return <></>;
    if (children.length === 0) {
        return (
            <NoItems
                icon={isSpace ? "bx bx-planet" : "bx bx-folder-open"}
                text={isSpace ? t("space.empty") : t("folder.empty")}
            >
                <div className="folder-buttons">{addButtons}</div>
            </NoItems>
        );
    }

    return (
        <div className="folder-contents">
            <div className="folder-toolbar">
                <span className="folder-count">{t("folder.count", { count: children.length })}</span>
                <div className="folder-buttons">{addButtons}</div>
            </div>
            <ul className="folder-list">
                {children.map((child) => (
                    <li key={child.noteId}>
                        <NoteLink
                            notePath={`${folderPath}/${child.noteId}`} showNoteIcon noPreview
                            containerClassName="folder-note"
                        />
                        <span className="folder-type">{getNoteTypeTitle(child)}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/** The notes in the folder, once they are loaded. Only an archived folder lists archived notes. */
function useFolderContents(folder: FNote) {
    const [ contents, setContents ] = useState<FNote[]>();
    const refresh = useCallback(async () => {
        const children = await folder.getChildNotes();
        setContents(children.filter((child) =>
            child.noteId !== "_hidden" && (folder.isArchived || !child.isArchived)));
    }, [ folder ]);
    useEffect(() => void refresh(), [ refresh ]);
    useTriliumEvent("frocaReloaded", () => void refresh());
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getBranchRows().some(({ parentNoteId }) => parentNoteId === folder.noteId)
            || loadResults.getAttributeRows().some(({ name }) => name === "archived")
            || folder.getChildNoteIds().some((noteId) => loadResults.isNoteReloaded(noteId))) {
            void refresh();
        }
    });
    return contents;
}
