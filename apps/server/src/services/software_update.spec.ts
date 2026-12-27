import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ctrl = vi.hoisted(() => ({
    checkForUpdates: true,
    skippedVersion: "",
    putTransient: vi.fn((..._args: unknown[]) => "ownerToken"),
    dismissTransient: vi.fn(),
    log: { info: vi.fn(), error: vi.fn() },
    listeners: [] as { name: string; listener: (data: Record<string, unknown>) => void }[]
}));

vi.mock("@triliumnext/core", async (importOriginal) => {
    const original = await importOriginal<typeof import("@triliumnext/core")>();
    return {
        ...original,
        getLog: () => ctrl.log,
        options: {
            getOptionBool: () => ctrl.checkForUpdates,
            getOption: () => ctrl.skippedVersion
        },
        events: {
            ENTITY_CHANGED: "ENTITY_CHANGED",
            ENTITY_CHANGE_SYNCED: "ENTITY_CHANGE_SYNCED",
            subscribe: (name: string, listener: (data: Record<string, unknown>) => void) => {
                ctrl.listeners.push({ name, listener });
            }
        },
        notifications: {
            getNotificationService: () => ({
                putTransient: ctrl.putTransient,
                dismissTransient: ctrl.dismissTransient
            })
        }
    };
});

vi.mock("i18next", () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key)
}));

interface Release {
    release: number;
    version: string;
}

const RELEASE_2: Release = { release: 2, version: "0.109.0-desk.2" };

const fetchLatest = vi.fn<() => Promise<Release>>();
let source: { release: number; fetchLatest: typeof fetchLatest };

async function start() {
    const module = await import("./software_update.js");
    module.setSoftwareUpdateSource(source);
    module.startSoftwareUpdateCheck();
    await vi.advanceTimersByTimeAsync(0);
    return module;
}

function changeOption(event: "ENTITY_CHANGED" | "ENTITY_CHANGE_SYNCED", checkForUpdates: boolean) {
    ctrl.checkForUpdates = checkForUpdates;
    emitOption(event, { name: "checkForUpdates", value: String(checkForUpdates) });
}

function emitOption(event: "ENTITY_CHANGED" | "ENTITY_CHANGE_SYNCED", row: { name: string; value: string }) {
    for (const { name, listener } of ctrl.listeners) {
        if (name === event) {
            listener({ entityName: "options", entity: row, entityRow: row });
        }
    }
}

beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    ctrl.checkForUpdates = true;
    ctrl.skippedVersion = "";
    ctrl.putTransient.mockClear();
    ctrl.dismissTransient.mockClear();
    ctrl.log.info.mockClear();
    ctrl.listeners = [];
    fetchLatest.mockReset().mockResolvedValue(RELEASE_2);
    source = { release: 1, fetchLatest };
});

afterEach(() => {
    vi.useRealTimers();
});

describe("startSoftwareUpdateCheck", () => {
    it("shows a newer release as a built-in transient notification with a button that installs it", async () => {
        await start();

        expect(ctrl.putTransient).toHaveBeenCalledOnce();
        const [ id, input, producer ] = ctrl.putTransient.mock.calls[0];
        expect(id).toBe("trilium:software-update");
        expect(producer).toEqual({ kind: "built-in", name: "trilium:software-update" });
        expect(input).toMatchObject({
            title: `notifications.software-update-title {"version":"0.109.0-desk.2"}`,
            handler: "trilium:software-update",
            actions: [
                { id: "install", caption: "notifications.software-update-install" },
                { id: "skip:2", caption: "notifications.software-update-skip" }
            ]
        });
    });

    it("never checks in an installation that cannot update itself", async () => {
        const { startSoftwareUpdateCheck } = await import("./software_update.js");
        startSoftwareUpdateCheck();
        await vi.advanceTimersByTimeAsync(0);
        expect(ctrl.listeners).toEqual([]);
        expect(ctrl.log.info).not.toHaveBeenCalled();
    });

    it("shows nothing while the running release is the latest, or the server cannot be reached", async () => {
        source.release = 2;
        await start();
        expect(ctrl.putTransient).not.toHaveBeenCalled();

        vi.resetModules();
        source.release = 1;
        fetchLatest.mockRejectedValue(new Error("offline"));
        await start();
        expect(ctrl.putTransient).not.toHaveBeenCalled();
        expect(ctrl.log.info).toHaveBeenCalledWith("Could not check for a newer release: Error: offline");
    });

    it("checks again on the interval and ends the notice once this instance is up to date", async () => {
        const { UPDATE_CHECK_INTERVAL } = await start();
        await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL);
        expect(fetchLatest).toHaveBeenCalledTimes(2);
        expect(ctrl.putTransient).toHaveBeenCalledOnce();

        source.release = 2;
        await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL);
        expect(ctrl.dismissTransient).toHaveBeenCalledWith("trilium:software-update", "ownerToken");
    });

    it("follows the option, here and by sync", async () => {
        ctrl.checkForUpdates = false;
        await start();
        expect(fetchLatest).not.toHaveBeenCalled();

        changeOption("ENTITY_CHANGE_SYNCED", true);
        await vi.advanceTimersByTimeAsync(0);
        expect(ctrl.putTransient).toHaveBeenCalledOnce();

        changeOption("ENTITY_CHANGED", false);
        expect(ctrl.dismissTransient).toHaveBeenCalledWith("trilium:software-update", "ownerToken");
    });

    it("ignores the changes of other options and of other entities", async () => {
        await start();
        for (const event of [ "ENTITY_CHANGED", "ENTITY_CHANGE_SYNCED" ]) {
            for (const { name, listener } of ctrl.listeners) {
                if (name === event) {
                    const row = { name: "theme", value: "dark" };
                    listener({ entityName: "options", entity: row, entityRow: row });
                    listener({ entityName: "notes", entity: { name: "checkForUpdates" } });
                }
            }
        }
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchLatest).toHaveBeenCalledOnce();
        expect(ctrl.dismissTransient).not.toHaveBeenCalled();
    });

    it("drops the result of a check that the option overtook", async () => {
        let answer: (value: Release) => void = () => undefined;
        fetchLatest.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        await start();

        changeOption("ENTITY_CHANGED", false);
        answer(RELEASE_2);
        await vi.advanceTimersByTimeAsync(0);
        expect(ctrl.putTransient).not.toHaveBeenCalled();
    });

    it("logs a notice that the notification service refuses to show or to end", async () => {
        ctrl.putTransient.mockImplementationOnce(() => { throw new Error("transient-limit"); });
        const { UPDATE_CHECK_INTERVAL } = await start();
        expect(ctrl.log.error).toHaveBeenCalledWith(
            "Could not show the notice of a newer release: Error: transient-limit");

        await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL);
        expect(ctrl.putTransient).toHaveBeenCalledTimes(2);
        ctrl.dismissTransient.mockImplementationOnce(() => { throw new Error("not-owner"); });
        changeOption("ENTITY_CHANGED", false);
        expect(ctrl.log.error).toHaveBeenCalledWith(
            "Could not end the notice of a newer release: Error: not-owner");
    });
});

describe("skippedSoftwareUpdateVersion", () => {
    it("ignores a version that Trilium itself stored", async () => {
        ctrl.skippedVersion = "0.109.0";
        await start();
        expect(ctrl.putTransient).toHaveBeenCalledOnce();
    });

    it("hides a skipped release, here and by sync, and shows the next one", async () => {
        ctrl.skippedVersion = "2";
        const { UPDATE_CHECK_INTERVAL } = await start();
        expect(ctrl.putTransient).not.toHaveBeenCalled();

        emitOption("ENTITY_CHANGE_SYNCED", { name: "skippedSoftwareUpdateVersion", value: "" });
        expect(fetchLatest).toHaveBeenCalledOnce();
        expect(ctrl.putTransient).toHaveBeenCalledOnce();

        emitOption("ENTITY_CHANGED", { name: "skippedSoftwareUpdateVersion", value: "2" });
        expect(ctrl.dismissTransient).toHaveBeenCalledWith("trilium:software-update", "ownerToken");

        fetchLatest.mockResolvedValue({ release: 3, version: "0.110.0-desk.3" });
        await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL);
        expect(ctrl.putTransient).toHaveBeenCalledTimes(2);
        expect(ctrl.putTransient.mock.calls[1][1]).toMatchObject({
            title: `notifications.software-update-title {"version":"0.110.0-desk.3"}`
        });
    });
});
