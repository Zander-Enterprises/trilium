import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    saveOutstandingChanges: vi.fn(() => true),
    showPersistent: vi.fn(),
    closePersistent: vi.fn(),
    showErrorTitleAndMessage: vi.fn()
}));

vi.mock("../components/app_context.js", () => ({
    default: {}, saveOutstandingChanges: mocks.saveOutstandingChanges
}));
vi.mock("./toast.js", () => ({ default: mocks }));
vi.mock("./i18n.js", () => ({ t: (key: string) => key }));

import { announceSoftwareUpdate, installSoftwareUpdate } from "./software_update.js";

const installUpdate = vi.fn<(onProgress: (percent: number) => void) => Promise<void>>();
const restartIntoUpdate = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.stubGlobal("electronApi", { window: { installUpdate, restartIntoUpdate } });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe("installSoftwareUpdate", () => {
    it("shows the progress, and restarts only once the window has saved", async () => {
        installUpdate.mockImplementation(async (onProgress) => { onProgress(40); onProgress(100); });
        mocks.saveOutstandingChanges.mockReturnValueOnce(false).mockReturnValueOnce(false);

        const done = installSoftwareUpdate();
        await vi.advanceTimersByTimeAsync(250);
        expect(restartIntoUpdate).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(250);
        await done;

        expect(mocks.showPersistent.mock.calls.map(([ { message, progress } ]) => [ message, progress ]))
            .toEqual([
                [ "software_update.downloading", 0 ],
                [ "software_update.downloading", 0.4 ],
                [ "software_update.installing", 1 ],
                [ "software_update.restarting", 1 ]
            ]);
        expect(restartIntoUpdate).toHaveBeenCalledOnce();
    });

    it("starts from the button of the toast, which the progress replaces", async () => {
        installUpdate.mockResolvedValue();
        announceSoftwareUpdate("Desk 2 is available");
        const [ offer ] = mocks.showPersistent.mock.calls[0];
        expect(offer.message).toBe("Desk 2 is available");
        offer.buttons[0].onClick();
        await vi.advanceTimersByTimeAsync(0);
        expect(mocks.showPersistent.mock.calls[1][0])
            .toMatchObject({ id: offer.id, buttons: undefined, dismissible: false });
        expect(restartIntoUpdate).toHaveBeenCalledOnce();
    });

    it("says what failed and does not restart", async () => {
        installUpdate.mockRejectedValue(new Error("offline"));
        await installSoftwareUpdate();
        expect(mocks.closePersistent).toHaveBeenCalledWith("software-update");
        expect(mocks.showErrorTitleAndMessage)
            .toHaveBeenCalledWith("software_update.failed", "offline");
        expect(restartIntoUpdate).not.toHaveBeenCalled();
    });
});
