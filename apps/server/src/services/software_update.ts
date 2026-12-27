import {
    SOFTWARE_UPDATE_INSTALL_ACTION, SOFTWARE_UPDATE_NOTIFICATION, SOFTWARE_UPDATE_SKIP_ACTION_PREFIX
} from "@triliumnext/commons";
import { events, getLog, notifications, options } from "@triliumnext/core";
import { t } from "i18next";

/** How often to check for a newer release, in milliseconds. */
export const UPDATE_CHECK_INTERVAL = 30 * 60 * 1000;

interface Release {
    release: number;
    version: string;
}

/** An installation that can update itself: the release that runs, and how to find the latest one. */
export interface SoftwareUpdateSource {
    release: number;
    fetchLatest(): Promise<Release>;
}

const PRODUCER = { kind: "built-in", name: SOFTWARE_UPDATE_NOTIFICATION } as const;

let timer: ReturnType<typeof setTimeout> | undefined;
let ownerToken: string | undefined;
let shownRelease: number | undefined;
/** The latest release that the last successful check found. */
let latest: Release | undefined;
let source: SoftwareUpdateSource | undefined;
/** Counts the checks, so that a check that the option overtook drops its result. */
let checkCount = 0;

/** Turns the update check on. Only an application that can install the release calls it. */
export function setSoftwareUpdateSource(newSource: SoftwareUpdateSource) {
    source = newSource;
}

/**
 * Checks for a release newer than this instance while `checkForUpdates` is on, and shows it as a
 * transient notification in every window of this backend, unless the user skipped that release
 * (`skippedSoftwareUpdateVersion`). The notification is never stored, so each instance reports its
 * own version. Without a {@link SoftwareUpdateSource} it does nothing.
 */
export function startSoftwareUpdateCheck() {
    if (!source) {
        return;
    }

    void checkForUpdate();

    const onOptionChange = (option: { name: string; value: string }) => {
        if (option.name === "checkForUpdates") {
            void checkForUpdate();
        } else if (option.name === "skippedSoftwareUpdateVersion") {
            updateNotice(option.value);
        }
    };
    events.subscribe(events.ENTITY_CHANGED, ({ entityName, entity }) => {
        if (entityName === "options") onOptionChange(entity);
    });
    events.subscribe(events.ENTITY_CHANGE_SYNCED, ({ entityName, entityRow }) => {
        if (entityName === "options") onOptionChange(entityRow);
    });
}

async function checkForUpdate() {
    clearTimeout(timer);
    const check = ++checkCount;
    if (!options.getOptionBool("checkForUpdates")) {
        latest = undefined;
        hideNotice();
        return;
    }

    const release = await fetchLatest();
    if (check !== checkCount) {
        return;
    }

    if (release) {
        latest = release;
        updateNotice();
    }
    timer = setTimeout(() => void checkForUpdate(), UPDATE_CHECK_INTERVAL);
}

/** Shows the latest release while it is newer than this instance and than the skipped release. */
function updateNotice(skipped = options.getOption("skippedSoftwareUpdateVersion")) {
    // Trilium itself stored a version such as `0.105.0`, which skips no release of Desk.
    const skippedRelease = /^\d+$/.test(skipped) ? Number(skipped) : 0;
    if (source && latest && latest.release > Math.max(source.release, skippedRelease)) {
        showNotice(latest);
    } else {
        hideNotice();
    }
}

async function fetchLatest() {
    try {
        return await source?.fetchLatest();
    } catch (e) {
        getLog().info(`Could not check for a newer release: ${e}`);
        return undefined;
    }
}

function showNotice({ release, version }: Release) {
    if (release === shownRelease) {
        return;
    }

    try {
        ownerToken = notifications.getNotificationService().putTransient(SOFTWARE_UPDATE_NOTIFICATION, {
            title: t("notifications.software-update-title", { version }),
            icon: "bx bx-download",
            handler: SOFTWARE_UPDATE_NOTIFICATION,
            actions: [
                {
                    id: SOFTWARE_UPDATE_INSTALL_ACTION,
                    caption: t("notifications.software-update-install"),
                    icon: "bx bx-refresh"
                },
                {
                    id: `${SOFTWARE_UPDATE_SKIP_ACTION_PREFIX}${release}`,
                    caption: t("notifications.software-update-skip"),
                    icon: "bx bx-x"
                }
            ]
        }, PRODUCER, ownerToken);
        shownRelease = release;
    } catch (e) {
        getLog().error(`Could not show the notice of a newer release: ${e}`);
    }
}

function hideNotice() {
    if (ownerToken === undefined) {
        return;
    }

    try {
        notifications.getNotificationService().dismissTransient(SOFTWARE_UPDATE_NOTIFICATION, ownerToken);
    } catch (e) {
        getLog().error(`Could not end the notice of a newer release: ${e}`);
    }
    ownerToken = undefined;
    shownRelease = undefined;
}
