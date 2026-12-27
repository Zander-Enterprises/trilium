import { getLog, sync_options } from "@triliumnext/core";
import {
    DESK_RELEASE, type DeskReleaseFile, fetchLatestRelease, getReleaseFileUrl
} from "@triliumnext/server/src/services/desk_update.js";
import { setSoftwareUpdateSource } from "@triliumnext/server/src/services/software_update.js";
import { execFile } from "child_process";
import { createHash } from "crypto";
import electron, { type WebContents } from "electron";
import fs from "fs";
import path from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { promisify } from "util";

import { START_HIDDEN_FLAG } from "./auto_launch.js";

const EXECUTABLE = "trilium";
const PLATFORM = `${process.platform}-${process.arch}`;

let running: Promise<void> | undefined;

/**
 * Lets an installed Desk update itself. The installer (`scripts/desk/install.sh`) puts each release
 * in `<root>/versions/<number>` and starts the application through the link `<root>/current`, so an
 * update unpacks beside the running release, moves the link and restarts. Any other installation,
 * such as a package of the system, has no such folders and never offers an update.
 */
export function setupDeskUpdate(root = getInstallRoot(process.execPath)) {
    if (!root || DESK_RELEASE === 0) {
        return;
    }

    // The autostart entry must start the latest release, not the running one.
    process.env.TRILIUM_LAUNCH_EXEC ||= `"${getCurrentExecutable(root)}"`;

    setSoftwareUpdateSource({
        release: DESK_RELEASE,
        async fetchLatest() {
            return fetchLatestRelease(getHost());
        }
    });

    electron.ipcMain.handle("desk-update-install", (event) => {
        running ??= installLatest(root, event.sender).finally(() => { running = undefined; });
        return running;
    });
    electron.ipcMain.on("desk-update-restart", () => {
        electron.app.relaunch({
            execPath: getCurrentExecutable(root),
            args: process.argv.slice(1).filter((arg) => arg !== START_HIDDEN_FLAG)
        });
        electron.app.exit();
    });
}

/** The root of the installation that an executable belongs to, or `undefined` for another one. */
export function getInstallRoot(executable: string) {
    const match = /^(.+)\/versions\/\d+\/[^/]+$/.exec(executable);
    return match?.[1];
}

/** Downloads, checks and unpacks the latest release, then makes it the one that starts next. */
async function installLatest(root: string, sender: WebContents) {
    const host = getHost();
    const latest = await fetchLatestRelease(host);
    if (latest.release <= DESK_RELEASE) {
        return;
    }
    const file = latest.files[PLATFORM];
    if (!file) {
        throw new Error(`Desk ${latest.version} has no build for ${PLATFORM}.`);
    }

    getLog().info(`Installing Desk ${latest.version}`);
    await installArchive(root, latest.release, file, getReleaseFileUrl(host, file.name), (progress) => {
        if (!sender.isDestroyed()) {
            sender.send("desk-update-progress", progress);
        }
    });
}

export async function installArchive(
    root: string, release: number, file: DeskReleaseFile, url: string,
    onProgress: (progress: number) => void
) {
    const versions = path.join(root, "versions");
    const target = path.join(versions, String(release));
    const staging = `${target}.partial`;
    const archive = `${target}.tar.gz`;

    try {
        deleteFolder(staging);
        fs.mkdirSync(staging, { recursive: true });
        await downloadArchive(url, file, archive, onProgress);
        await promisify(execFile)("tar", [ "-xzf", archive, "-C", staging, "--no-same-owner" ]);
        fs.accessSync(path.join(staging, EXECUTABLE), fs.constants.X_OK);
        deleteFolder(target);
        fs.renameSync(staging, target);
    } finally {
        fs.rmSync(archive, { force: true });
        deleteFolder(staging);
    }

    const previous = readCurrentRelease(root);
    const link = path.join(root, "current.new");
    fs.rmSync(link, { force: true });
    fs.symlinkSync(path.join("versions", String(release)), link);
    fs.renameSync(link, path.join(root, "current"));

    for (const name of fs.readdirSync(versions)) {
        if (/^\d+$/.test(name) && ![ release, previous, DESK_RELEASE ].includes(Number(name))) {
            deleteFolder(path.join(versions, name));
        }
    }
}

/** Fails on an archive that is not the signed one, before anything unpacks it. */
async function downloadArchive(
    url: string, file: DeskReleaseFile, destination: string, onProgress: (progress: number) => void
) {
    const response = await fetch(url);
    if (!response.ok || !response.body) {
        throw new Error(`${url} answered ${response.status}`);
    }

    const hash = createHash("sha256");
    let size = 0;
    let percent = -1;
    await pipeline(
        Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
        new Transform({
            transform(chunk: Buffer, _encoding, callback) {
                size += chunk.length;
                if (size > file.size) {
                    callback(new Error("The download is larger than the release."));
                    return;
                }
                hash.update(chunk);
                const newPercent = Math.floor(size / file.size * 100);
                if (newPercent !== percent) {
                    percent = newPercent;
                    onProgress(percent);
                }
                callback(null, chunk);
            }
        }),
        fs.createWriteStream(destination)
    );
    if (hash.digest("hex") !== file.sha256) {
        throw new Error("The download does not match the release.");
    }
}

/** Electron's `fs` reads an `app.asar` as a folder, which `rmSync` cannot delete. */
function deleteFolder(folder: string) {
    const { noAsar } = process;
    process.noAsar = true;
    try {
        fs.rmSync(folder, { recursive: true, force: true });
    } finally {
        process.noAsar = noAsar;
    }
}

function readCurrentRelease(root: string) {
    try {
        return Number(path.basename(fs.readlinkSync(path.join(root, "current"))));
    } catch {
        return undefined;
    }
}

function getCurrentExecutable(root: string) {
    return path.join(root, "current", EXECUTABLE);
}

function getHost() {
    const host = sync_options.getSyncServerHost();
    if (!sync_options.isSyncSetup() || !host) {
        throw new Error("Sync is not set up, so there is no server to update from.");
    }
    return host;
}
