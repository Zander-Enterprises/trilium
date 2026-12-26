import "./index.css";

import { useCallback, useEffect, useMemo, useState } from "preact/hooks";

import type FNote from "../../../entities/fnote";
import { loadArchivedNotes, restoreNotes } from "../../../services/archive";
import branches from "../../../services/branches";
import { t } from "../../../services/i18n";
import { getNoteTypeTitle } from "../../../services/note_types";
import ActionButton from "../../react/ActionButton";
import Button from "../../react/Button";
import { useTriliumEvent } from "../../react/hooks/events";
import NoItems from "../../react/NoItems";
import NoteLink from "../../react/NoteLink";
import SettingsSearch from "../options/components/SettingsSearch";

/** The Archive, a tool note in a tab: the archived notes, to open, restore or delete. */
export default function ArchivePage() {
    const [ notes, setNotes ] = useState<FNote[]>();
    const [ query, setQuery ] = useState("");
    const refresh = useCallback(() => {
        void loadArchivedNotes().then(setNotes);
    }, []);
    useEffect(refresh, [ refresh ]);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getAttributeRows().some(({ name }) => name === "archived")
            || loadResults.getBranchRows().length > 0
            || loadResults.getNoteIds().some((noteId) => notes?.some((note) => note.noteId === noteId))) {
            refresh();
        }
    });
    useTriliumEvent("frocaReloaded", refresh);

    const shown = useMemo(() => {
        const wanted = query.trim().toLowerCase();
        return notes?.filter((note) => note.title.toLowerCase().includes(wanted));
    }, [ notes, query ]);

    return (
        <div className="archive-page">
            <p className="archive-intro">{t("archive.description")}</p>
            {!!notes?.length && (
                <SettingsSearch query={query} onChange={setQuery} placeholder={t("archive.search_placeholder")} />
            )}
            {notes?.length === 0 && <NoItems icon="bx bx-archive" text={t("archive.empty")} />}
            {!!notes?.length && shown?.length === 0 && (
                <NoItems icon="bx bx-search" text={t("archive.no_results")} size="small" />
            )}
            {!!shown?.length && (
                <ul className="archive-list">
                    {shown.map((note) => <ArchiveRow key={note.noteId} note={note} />)}
                </ul>
            )}
        </div>
    );
}

function ArchiveRow({ note }: { note: FNote }) {
    const notePath = note.getBestNotePathString();
    return (
        <li>
            <NoteLink notePath={notePath} showNoteIcon showNotePath noPreview containerClassName="archive-note" />
            <span className="archive-type">{getNoteTypeTitle(note)}</span>
            <Button
                text={t("archive.restore")}
                icon="bx-archive-out"
                size="small"
                onClick={() => void restoreNotes([ note ])}
            />
            <ActionButton
                icon="bx bx-trash"
                text={t("archive.delete")}
                onClick={() => void branches.deleteNotes(note.getParentBranchIds(), true, false)}
            />
        </li>
    );
}
