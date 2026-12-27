import { generateKeyPairSync, sign } from "crypto";
import express from "express";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";

import { fetchLatestRelease, readSignedRelease, registerDeskUpdateFeed } from "./desk_update.js";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicKeyText = publicKey.export({ format: "der", type: "spki" }).toString("base64");
const manifest = Buffer.from(JSON.stringify({ release: 7, version: "0.109.0-desk.7", files: {} }));

const cleanups: (() => void)[] = [];

afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("readSignedRelease", () => {
    it("reads a release signed with the key, and refuses any other", () => {
        const signature = sign(null, manifest, privateKey);
        expect(readSignedRelease(manifest, signature, publicKeyText).release).toBe(7);

        const changed = Buffer.from(manifest.toString().replace("7", "8"));
        expect(() => readSignedRelease(changed, signature, publicKeyText)).toThrow(/signature/);
        expect(() => readSignedRelease(manifest, signature)).toThrow(/signature/);

        const incomplete = Buffer.from(`{"release":"7"}`);
        expect(() => readSignedRelease(incomplete, sign(null, incomplete, privateKey), publicKeyText))
            .toThrow(/not valid/);
    });
});

describe("registerDeskUpdateFeed", () => {
    it("serves only the files of the folder, and nothing without one", async () => {
        const directory = mkdtempSync(join(tmpdir(), "desk-feed-"));
        cleanups.push(() => rmSync(directory, { recursive: true }));
        writeFileSync(join(directory, "release.json"), manifest);
        writeFileSync(join(directory, "release.json.sig"), sign(null, manifest, privateKey));
        writeFileSync(join(directory, ".hidden"), "x");

        const host = await listen(directory);
        const served = await fetch(`${host}/api/desk-update/release.json`);
        expect(served.headers.get("content-type")).toContain("application/json");
        expect(await served.text()).toBe(manifest.toString());
        for (const path of [ ".hidden", "", "%2e%2e%2f%2e%2e%2fetc%2fpasswd", "missing" ]) {
            expect((await fetch(`${host}/api/desk-update/${path}`)).ok, path).toBe(false);
        }

        // Signed with a key that this build does not trust.
        await expect(fetchLatestRelease(`${host}/`)).rejects.toThrow(/signature/);
        await expect(fetchLatestRelease(await listen(""))).rejects.toThrow(/404/);
    });
});

async function listen(directory: string) {
    const app = express();
    registerDeskUpdateFeed(app, directory);
    const server = app.listen(0, "127.0.0.1");
    cleanups.push(() => server.close());
    await new Promise((resolve) => server.once("listening", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
