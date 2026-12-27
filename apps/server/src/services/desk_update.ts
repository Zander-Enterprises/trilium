import { createPublicKey, verify } from "crypto";
import express, { type Express } from "express";

/** The number of this Desk release, which `scripts/desk/release.mts` builds in. 0 for any other build. */
export const DESK_RELEASE = Number(process.env.TRILIUM_DESK_RELEASE || 0);

/** Where a sync server serves the files of the latest release. */
export const DESK_UPDATE_PATH = "/api/desk-update";

/** The public half of the key that signs releases. The private half is never on the server. */
const DESK_PUBLIC_KEY = "MCowBQYDK2VwAyEAFHuReAHJdbeUJeiTXZzSAVE90plwr27Y5eKj9P7A3iU=";

const MANIFEST_NAME = "release.json";
const MANIFEST_TIMEOUT = 15_000;

/** The archive of the desktop application for one platform. */
export interface DeskReleaseFile {
    name: string;
    size: number;
    sha256: string;
}

/** What a signed `release.json` says. Releases are compared by `release`, never by `version`. */
export interface DeskRelease {
    release: number;
    version: string;
    /** By platform and architecture, such as `linux-x64`. */
    files: Record<string, DeskReleaseFile>;
}

/**
 * Serves the folder of the latest release, set as `TRILIUM_DESK_UPDATES_DIR`, to the desktop
 * applications that sync with this server. It needs no login: the files hold no user data, and an
 * application checks their signature.
 */
export function registerDeskUpdateFeed(app: Express, directory = process.env.TRILIUM_DESK_UPDATES_DIR) {
    if (directory) {
        app.use(DESK_UPDATE_PATH, express.static(directory, {
            index: false, redirect: false, dotfiles: "deny", fallthrough: false
        }));
    }
}

/** Downloads the description of the latest release. @throws when its signature does not match. */
export async function fetchLatestRelease(syncServerHost: string): Promise<DeskRelease> {
    const [ manifest, signature ] = await Promise.all([
        download(getReleaseFileUrl(syncServerHost, MANIFEST_NAME)),
        download(getReleaseFileUrl(syncServerHost, `${MANIFEST_NAME}.sig`))
    ]);
    return readSignedRelease(manifest, signature);
}

export function getReleaseFileUrl(syncServerHost: string, name: string) {
    return `${syncServerHost.replace(/\/+$/, "")}${DESK_UPDATE_PATH}/${encodeURIComponent(name)}`;
}

/** Checks the signature before it parses anything. */
export function readSignedRelease(
    manifest: Uint8Array, signature: Uint8Array, publicKey = DESK_PUBLIC_KEY
): DeskRelease {
    const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
    if (!verify(null, manifest, key, signature)) {
        throw new Error("The signature of the Desk release does not match.");
    }

    const release = JSON.parse(Buffer.from(manifest).toString("utf-8")) as DeskRelease;
    if (!Number.isSafeInteger(release.release) || typeof release.version !== "string"
        || typeof release.files !== "object" || release.files === null) {
        throw new Error("The description of the Desk release is not valid.");
    }
    return release;
}

async function download(url: string) {
    const response = await fetch(url, { signal: AbortSignal.timeout(MANIFEST_TIMEOUT) });
    if (!response.ok) {
        throw new Error(`${url} answered ${response.status}`);
    }
    return new Uint8Array(await response.arrayBuffer());
}
