import { execFileSync } from "child_process";
import { createHash } from "crypto";
import fs from "fs";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ default: {} }));
vi.mock("@triliumnext/core", () => ({ getLog: vi.fn(), sync_options: {} }));
vi.mock("@triliumnext/server/src/services/software_update.js", () => ({
    setSoftwareUpdateSource: vi.fn()
}));
vi.mock("./auto_launch.js", () => ({ START_HIDDEN_FLAG: "--start-hidden" }));

import { getInstallRoot, installArchive } from "./desk_update.js";

let root: string;
let server: Server;
let archive: Buffer;
let url: string;

beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "desk-install-"));
    for (const release of [ "1", "2", "3" ]) {
        fs.mkdirSync(path.join(root, "versions", release), { recursive: true });
    }
    fs.symlinkSync("versions/3", path.join(root, "current"));

    const source = fs.mkdtempSync(path.join(os.tmpdir(), "desk-source-"));
    fs.writeFileSync(path.join(source, "trilium"), "release 4", { mode: 0o755 });
    archive = execFileSync("tar", [ "-czf", "-", "-C", source, "." ]);
    fs.rmSync(source, { recursive: true });

    server = createServer((_req, res) => res.end(archive));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterEach(() => {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
});

describe("installArchive", () => {
    it("moves the link to the new release and keeps only the one before it", async () => {
        const onProgress = vi.fn();
        await installArchive(root, 4, describeArchive(), url, onProgress);

        expect(fs.readFileSync(path.join(root, "current", "trilium"), "utf-8")).toBe("release 4");
        expect(fs.readdirSync(path.join(root, "versions")).sort()).toEqual([ "3", "4" ]);
        expect(onProgress).toHaveBeenLastCalledWith(100);
    });

    it("leaves the running release in place when the download is not the signed one", async () => {
        const wrong = { ...describeArchive(), sha256: "0".repeat(64) };
        await expect(installArchive(root, 4, wrong, url, vi.fn())).rejects.toThrow(/does not match/);
        const short = { ...describeArchive(), size: 10 };
        await expect(installArchive(root, 4, short, url, vi.fn())).rejects.toThrow(/larger/);

        expect(fs.readlinkSync(path.join(root, "current"))).toBe("versions/3");
        expect(fs.readdirSync(path.join(root, "versions")).sort()).toEqual([ "1", "2", "3" ]);
    });
});

describe("getInstallRoot", () => {
    it("recognizes only the folders of the installer", () => {
        expect(getInstallRoot("/home/me/.local/share/desk/versions/12/trilium"))
            .toBe("/home/me/.local/share/desk");
        expect(getInstallRoot("/usr/lib/electron45/electron")).toBeUndefined();
        expect(getInstallRoot("/opt/versions/beta/trilium")).toBeUndefined();
    });
});

function describeArchive() {
    return {
        name: "desk.tar.gz",
        size: archive.length,
        sha256: createHash("sha256").update(archive).digest("hex")
    };
}
