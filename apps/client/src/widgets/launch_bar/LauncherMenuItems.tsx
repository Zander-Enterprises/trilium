import { useContext, useMemo } from "preact/hooks";

import appContext, { type CommandNames } from "../../components/app_context";
import type FNote from "../../entities/fnote";
import { isExperimentalFeatureEnabled } from "../../services/experimental_features";
import { t } from "../../services/i18n";
import { FormDropdownDivider, FormDropdownSubmenu, FormListItem } from "../react/FormList";
import { useChildNotes, useNoteLabelBoolean } from "../react/hooks/note";
import { MenuContext } from "../react/menu_context";
import { MobileBookmarkItem } from "./BookmarkMenu";
import CalendarDropdown from "./CalendarDropdown";
import { COMPACT_LAUNCHER_IDS } from "./CompactLaunchBar";
import { useLauncherIconAndTitle } from "./launch_bar_widgets";
import { launchLauncher } from "./launch_launcher";
import { useLauncherChildNotes } from "./LauncherContainer";
import { useProtectedSessionAvailable } from "./ProtectedSessionStatusWidget";

/** The launchers of the launch bar as rows, for the logo menu of the compact layout. */
export default function LauncherMenuItems() {
    const launchers = useLauncherChildNotes()?.filter(isListed);
    if (!launchers?.length) return null;

    return <>
        {launchers.map((note) => <LauncherItem key={note.noteId} note={note} />)}
        <FormDropdownDivider />
    </>;
}

/** The commands that the logo menu has a row for in every layout. */
const MENU_COMMANDS = [ "showOptions", "showDeletedNotes", "showArchive", "toggleZenMode", "showReminderList" ];

/** Whether the menu shows a row for the launcher. A custom widget draws its own button, so it has none. */
function isListed(note: FNote) {
    if (note.type !== "launcher") return true;
    if (COMPACT_LAUNCHER_IDS.includes(note.noteId)) return false;

    switch (note.getLabelValue("launcherType")) {
        case "command": return !MENU_COMMANDS.includes(note.getLabelValue("command") ?? "");
        case "note":
        case "script": return true;
        case "builtinWidget": return note.getLabelValue("builtinWidget") === "sidebarChat"
            ? isExperimentalFeatureEnabled("llm")
            : LISTED_WIDGETS.includes(note.getLabelValue("builtinWidget") ?? "");
        default: return false;
    }
}

const LISTED_WIDGETS = [
    "calendar", "bookmarks", "protectedSession", "todayInJournal", "backInHistoryButton", "forwardInHistoryButton"
];

function LauncherItem({ note }: { note: FNote }) {
    const [ isBookmarkFolder ] = useNoteLabelBoolean(note, "bookmarkFolder");
    const { icon, title } = useLauncherIconAndTitle(note);

    if (note.type !== "launcher" && isBookmarkFolder) {
        return <MobileBookmarkItem noteId={note.noteId} bookmarkFolder />;
    }

    switch (note.type === "launcher" ? note.getLabelValue("builtinWidget") : undefined) {
        case "calendar": return <CalendarItem icon={icon} title={title} />;
        case "bookmarks": return <BookmarksItem title={title} />;
        case "protectedSession": return <ProtectedSessionItem />;
        case "backInHistoryButton": return <CommandItem icon={icon} title={title} command="backInNoteHistory" />;
        case "forwardInHistoryButton": return <CommandItem icon={icon} title={title} command="forwardInNoteHistory" />;
        case "sidebarChat": return (
            <FormListItem icon={icon} onClick={() => void appContext.triggerEvent("selectRightPaneTab", { tabId: "chat" })}>
                {title}
            </FormListItem>
        );
        default: return <FormListItem icon={icon} onClick={(e) => void launchLauncher(note, e)}>{title}</FormListItem>;
    }
}

function CommandItem({ icon, title, command }: { icon: string, title: string, command: CommandNames }) {
    return <FormListItem icon={icon} onClick={() => void appContext.triggerCommand(command)}>{title}</FormListItem>;
}

function ProtectedSessionItem() {
    const isActive = useProtectedSessionAvailable();
    return isActive
        ? <CommandItem icon="bx bx-check-shield" title={t("compact_launch_bar.leave_protected_session")} command="leaveProtectedSession" />
        : <CommandItem icon="bx bx-shield-quarter" title={t("compact_launch_bar.enter_protected_session")} command="enterProtectedSession" />;
}

/** The bookmarks, or nothing while there is none, as in the launch bar. */
function BookmarksItem({ title }: { title: string }) {
    const bookmarks = useChildNotes("_lbBookmarks");
    if (bookmarks.length === 0) return null;

    return (
        <FormDropdownSubmenu icon="bx bx-bookmark" title={title}>
            {bookmarks.map((note) => (
                <MobileBookmarkItem
                    key={note.noteId}
                    noteId={note.noteId}
                    bookmarkFolder={note.isLabelTruthy("bookmarkFolder")}
                />
            ))}
        </FormDropdownSubmenu>
    );
}

function CalendarItem({ icon, title }: { icon: string, title: string }) {
    const menu = useContext(MenuContext);
    const close = menu?.close;
    const dropdownRef = useMemo(() => ({
        current: { show() {}, hide: () => close?.(), toggle: () => close?.() }
    }), [ close ]);

    return (
        <FormDropdownSubmenu icon={icon} title={title} submenuClassName="calendar-dropdown-menu">
            <CalendarDropdown shownCount={1} dropdownRef={dropdownRef} />
        </FormDropdownSubmenu>
    );
}
