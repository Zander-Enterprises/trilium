import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context.js";
import Component from "../../components/component.js";
import options from "../../services/options.js";
import toast from "../../services/toast.js";
import { buildNote } from "../../test/easy-froca.js";
import { ParentComponent } from "../react/react_utils.js";
import CompactLaunchBar from "./CompactLaunchBar.js";
import LauncherMenuItems from "./LauncherMenuItems.js";

const h = vi.hoisted(() => ({ isElectron: true, showLauncherContextMenu: vi.fn() }));

vi.mock("../../services/utils", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/utils")>(),
    isElectron: () => h.isElectron
}));
vi.mock("../../menus/launcher_button_context_menu", () => ({ showLauncherContextMenu: h.showLauncherContextMenu }));
vi.mock("./RecordMeetingButton", () => ({ default: () => <span className="record-meeting-button" /> }));

let container: HTMLDivElement;

async function mount(content: preact.ComponentChildren) {
    container = document.createElement("div");
    document.body.appendChild(container);
    act(() => render(<ParentComponent.Provider value={new Component()}>{content}</ParentComponent.Provider>, container));
    for (let i = 0; i < 4; i++) {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
    }
}

const launcher = (id: string, title: string, launcherType: string, name: string, value: string) => ({
    id, title, type: "launcher" as const, "#launcherType": launcherType, [name]: value
});

describe("compact launch bar", () => {
    beforeEach(() => {
        h.isElectron = true;
        options.set("syncServerHost", "https://example.com");
        options.set("syncServerHostOverridden", "false");
        options.set("transcriptionEnabled", "false");
        options.set("experimentalFeatures", "[]");
        buildNote({ id: "_lbBookmarks", title: "Bookmarks", type: "launcher" });
        buildNote({ id: "_lbVisibleLaunchers", title: "Visible Launchers", children: [
            launcher("_lbNewNote", "New note", "command", "#command", "createNoteIntoInbox"),
            launcher("_lbRecordMeeting", "Record", "builtinWidget", "#builtinWidget", "recordMeeting"),
            launcher("_lbSyncStatus", "Sync", "builtinWidget", "#builtinWidget", "syncStatus"),
            launcher("_lbSearch", "Search notes", "command", "#command", "searchNotes"),
            launcher("_lbSettings", "Settings", "command", "#command", "showOptions"),
            launcher("_lbSpacer1", "Spacer", "builtinWidget", "#builtinWidget", "spacer"),
            launcher("_lbProtectedSession", "Protected", "builtinWidget", "#builtinWidget", "protectedSession"),
            { id: "pinned", title: "Pinned note" }
        ] });
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
        vi.restoreAllMocks();
    });

    it("shows the menu, sync, transcription and new note from left to right", async () => {
        await mount(<CompactLaunchBar />);
        const parts = [ ".global-menu", ".sync-status-widget", ".transcribe-setup", ".launcher-button:not(.transcribe-setup, .sync-status-widget)" ]
            .map((selector) => container.querySelector(`#launcher-pane > ${selector}`));
        const children = [ ...container.querySelector("#launcher-pane")?.children ?? [] ];
        const places = parts.map((part) => (part ? children.indexOf(part) : -1));
        expect(places).not.toContain(-1);
        expect(places).toEqual([ ...places ].sort((a, b) => a - b));

        const trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        container.querySelector<HTMLElement>(".transcribe-setup")?.click();
        expect(trigger).toHaveBeenCalledWith("showOptions", { section: "_optionsTranscription" });
    });

    it("shows the record button once transcription is on", async () => {
        options.set("transcriptionEnabled", "true");
        await mount(<CompactLaunchBar />);
        expect(container.querySelector(".record-meeting-button")).not.toBeNull();
    });

    it("keeps all four buttons in a browser without sync", async () => {
        h.isElectron = false;
        options.set("syncServerHost", "");
        await mount(<CompactLaunchBar />);
        const bar = container.querySelector("#launcher-pane");
        expect(bar?.querySelector(".global-menu")).not.toBeNull();
        expect(bar?.querySelectorAll(":scope > .launcher-button")).toHaveLength(3);

        const trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        const show = vi.spyOn(toast, "showMessage").mockReturnValue(undefined);
        container.querySelector<HTMLElement>(".sync-setup")?.click();
        expect(trigger).toHaveBeenCalledExactlyOnceWith("showOptions", { section: "_optionsSync" });
        container.querySelector<HTMLElement>(".transcribe-setup")?.click();
        expect(show).toHaveBeenCalledOnce();
        expect(container.querySelector(".record-meeting-button")).toBeNull();
    });

    it("opens the menu of the launch bar, not of a button, which stays", async () => {
        await mount(<CompactLaunchBar />);
        container.querySelector(".transcribe-setup")
            ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
        await vi.waitFor(() => expect(h.showLauncherContextMenu).toHaveBeenCalledOnce());
        expect(h.showLauncherContextMenu.mock.calls[0][0]).toBeNull();
    });

    it("lists the other launchers in the logo menu, without what the menu has already", async () => {
        await mount(<LauncherMenuItems />);
        const rows = [ ...container.querySelectorAll<HTMLElement>(".dropdown-item") ];
        expect(rows).toHaveLength(3);
        expect(rows[1].querySelector(".bx-shield-quarter")).not.toBeNull();
        expect([ rows[0], rows[2] ].map((row) => row.textContent?.trim())).toEqual([
            "Search notes", "Pinned note"
        ]);
        const trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        act(() => rows[0].click());
        await vi.waitFor(() => expect(trigger).toHaveBeenCalledWith("searchNotes"));
    });
});
