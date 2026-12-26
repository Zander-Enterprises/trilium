import "./CompactLaunchBar.css";

import { useCallback } from "preact/hooks";

import appContext from "../../components/app_context";
import type FNote from "../../entities/fnote";
import { t } from "../../services/i18n";
import toast from "../../services/toast";
import { isElectron } from "../../services/utils";
import GlobalMenu from "../buttons/global_menu";
import { useChildNotes, useNote, useNoteLabel } from "../react/hooks/note";
import { useGlobalShortcut } from "../react/hooks/shortcuts";
import {
    LaunchBarActionButton, LaunchBarContext, showLauncherContextMenu
} from "./launch_bar_widgets";
import { launchLauncher } from "./launch_launcher";
import { LazyRecordMeetingButton, useLauncherChildNotes } from "./LauncherContainer";
import { CommandButton } from "./LauncherDefinitions";
import SyncStatus from "./SyncStatus";

/** The launchers that the compact layout keeps as buttons. The logo menu lists the other ones. */
export const COMPACT_LAUNCHER_IDS = [ "_lbSyncStatus", "_lbRecordMeeting", "_lbNewNote" ];

/**
 * The launch bar of the compact layout: a row above the note tree with the logo menu, the sync
 * status, the transcription and a new note.
 */
export default function CompactLaunchBar() {
    const syncStatus = useNote("_lbSyncStatus", true);
    const recordMeeting = useNote("_lbRecordMeeting", true);
    const newNote = useNote("_lbNewNote", true);

    return (
        <LaunchBarContext.Provider value={BAR_CONTEXT}>
            <div
                id="launcher-pane"
                className="horizontal compact"
                // The buttons are fixed, so their own menus, which remove a launcher, do not open.
                onContextMenuCapture={(e) => {
                    e.stopPropagation();
                    void showLauncherContextMenu(null, e);
                }}
            >
                <GlobalMenu isHorizontalLayout={false} listsLaunchers />
                <div className="compact-launch-bar-spacer" />
                {syncStatus && <SyncStatus launcherNote={syncStatus} whenOff={<SyncSetupButton />} />}
                {recordMeeting && <TranscribeButton launcherNote={recordMeeting} />}
                {newNote && <CommandButton launcherNote={newNote} />}
                <LauncherShortcuts />
            </div>
        </LaunchBarContext.Provider>
    );
}

const BAR_CONTEXT = { isHorizontalLayout: true };

/** Opens the sync settings, in place of the sync status while no server is set up. */
function SyncSetupButton() {
    return (
        <LaunchBarActionButton
            className="sync-setup"
            icon="bx bx-wifi-off"
            text={t("compact_launch_bar.set_up_sync")}
            onClick={() => void appContext.triggerCommand("showOptions", { section: "_optionsSync" })}
        />
    );
}

/**
 * Records a meeting. While that button has nothing to show, because the transcription is off or the
 * computer cannot do it, one that opens its settings takes its place in the stylesheet.
 */
function TranscribeButton({ launcherNote }: { launcherNote: FNote }) {
    return <>
        {isElectron() && <LazyRecordMeetingButton launcherNote={launcherNote} />}
        <LaunchBarActionButton
            className="transcribe-setup"
            icon="bx bx-microphone"
            text={isElectron()
                ? t("compact_launch_bar.set_up_transcription")
                : t("compact_launch_bar.transcription_desktop_only")}
            onClick={() => (isElectron()
                ? void appContext.triggerCommand("showOptions", { section: "_optionsTranscription" })
                : toast.showMessage(t("compact_launch_bar.transcription_desktop_only")))}
        />
    </>;
}

/** Binds the keyboard shortcuts of the launchers that have no button in this layout. */
function LauncherShortcuts() {
    const launchers = useLauncherChildNotes() ?? [];
    const bookmarks = useChildNotes("_lbBookmarks");

    return <>
        {[ ...launchers, ...bookmarks ].map((note) => <LauncherShortcut key={note.noteId} note={note} />)}
    </>;
}

function LauncherShortcut({ note }: { note: FNote }) {
    const [ shortcut ] = useNoteLabel(note, "keyboardShortcut");
    const launch = useCallback((e: KeyboardEvent) => void launchLauncher(note, e), [ note ]);
    useGlobalShortcut(shortcut, launch);
    return null;
}
