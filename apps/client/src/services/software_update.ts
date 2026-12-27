import appContext, { saveOutstandingChanges } from "../components/app_context.js";
import { t } from "./i18n.js";
import toast from "./toast.js";

const TOAST_ID = "software-update";
const SAVE_ATTEMPTS = 20;
const SAVE_INTERVAL = 250;

/**
 * Downloads and installs the latest release, saves what this window has not saved, and restarts the
 * application into it. A failure leaves the running release in place.
 */
export async function installSoftwareUpdate() {
    const app = window.electronApi?.window;
    if (!app) {
        return;
    }

    showProgress(t("software_update.downloading"), 0);
    try {
        await app.installUpdate((percent) => {
            showProgress(percent < 100
                ? t("software_update.downloading")
                : t("software_update.installing"), percent / 100);
        });
    } catch (e) {
        toast.closePersistent(TOAST_ID);
        toast.showErrorTitleAndMessage(
            t("software_update.failed"), e instanceof Error ? e.message : String(e));
        return;
    }

    showProgress(t("software_update.restarting"), 1);
    for (let i = 0; i < SAVE_ATTEMPTS && !saveOutstandingChanges(appContext); i++) {
        await new Promise((resolve) => setTimeout(resolve, SAVE_INTERVAL));
    }
    app.restartIntoUpdate();
}

/** Offers the release in a toast, which stays until the user presses a button or closes it. */
export function announceSoftwareUpdate(title: string) {
    if (!window.electronApi) {
        return;
    }

    toast.showPersistent({
        id: TOAST_ID,
        icon: "bx bx-download",
        message: title,
        buttons: [ {
            text: t("software_update.install"),
            onClick: () => void installSoftwareUpdate()
        } ]
    });
}

function showProgress(message: string, progress: number) {
    toast.showPersistent({
        id: TOAST_ID, icon: "bx bx-download", message, progress, dismissible: false, buttons: undefined
    });
}
