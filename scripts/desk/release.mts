/**
 * Builds a Desk release from the committed code, signs it, puts it on the server and offers it to
 * every desktop application that syncs with that server: `pnpm desk:release`.
 *
 * `~/.config/desk/release.json` holds what must not be in the repository: `ssh` (the server to
 * install on), `host` (its address as the desktops reach it) and `port` (its local port).
 * `~/.config/desk/signing-key.pem` holds the private key. An installed Desk accepts no release that
 * another key signed. `--build-only` stops before anything is sent, `--release <number>` builds that
 * release instead of the next one, and `--uncommitted` builds the working tree as it is.
 */

import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import {
    copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "../..");
const CONFIG_DIR = join(homedir(), ".config/desk");
const OUT = join(ROOT, "upload/desk");
const BUILD_INFO = join(ROOT, "packages/trilium-core/src/services/build.ts");
const PLATFORM = "linux-x64";

function main(argv: string[]) {
    const config = JSON.parse(readFileSync(join(CONFIG_DIR, "release.json"), "utf-8")) as {
        ssh: string; host: string; port: number;
    };
    const key = createPrivateKey(readFileSync(join(CONFIG_DIR, "signing-key.pem")));
    const publicKey = createPublicKey(key).export({ format: "der", type: "spki" }).toString("base64");
    checkPublicKey(publicKey);
    if (!argv.includes("--uncommitted")) {
        checkCommitted();
    }

    const chosen = argv.indexOf("--release");
    const release = chosen === -1 ? getNextRelease(config.ssh) : Number(argv[chosen + 1]);
    const { version: base } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"));
    const version = `${base}-desk.${release}`;
    console.log(`Building Desk ${version}`);

    rmSync(OUT, { recursive: true, force: true });
    mkdirSync(OUT, { recursive: true });
    build(release);

    const name = `desk-${release}-${PLATFORM}.tar.gz`;
    const archive = join(OUT, name);
    run("tar", [ "-czf", archive, "-C", findOutput("apps/desktop/dist/out", PLATFORM), "." ]);
    copyFileSync(findOutput("apps/server/out", ".tar.xz"), join(OUT, "server.tar.xz"));

    const manifest = Buffer.from(JSON.stringify({
        release,
        version,
        files: { [PLATFORM]: { name, size: statSync(archive).size, sha256: hashFile(archive) } }
    }));
    writeFileSync(join(OUT, "release.json"), manifest);
    writeFileSync(join(OUT, "release.json.sig"), sign(null, manifest, key));
    writeFileSync(join(OUT, "install.sh"), readFileSync(join(import.meta.dirname, "install.sh"), "utf-8")
        .replace("@DESK_HOST@", config.host)
        .replace("@DESK_PUBLIC_KEY@", publicKey));

    if (argv.includes("--build-only")) {
        console.log(`Built ${version} in ${OUT}`);
        return;
    }

    run("ssh", [ config.ssh, "rm -rf ~/apps/trilium/incoming && mkdir -p ~/apps/trilium/incoming" ]);
    const files = readdirSync(OUT).map((file) => join(OUT, file));
    run("scp", [ "-q", ...files, `${config.ssh}:apps/trilium/incoming/` ]);
    execFileSync("ssh", [ config.ssh, "bash", "-s", "--", String(release), String(config.port) ], {
        input: readFileSync(join(import.meta.dirname, "deploy-server.sh")),
        stdio: [ "pipe", "inherit", "inherit" ]
    });
    console.log(`Desk ${version} is out. Open applications offer it within half an hour.`);
}

/** Builds from the working tree, with the commit and the release number built in. */
function build(release: number) {
    const buildInfo = readFileSync(BUILD_INFO);
    const env = { ...process.env, TRILIUM_DESK_RELEASE: String(release) };
    try {
        run("pnpm", [ "chore:update-build-info" ], env);
        run("pnpm", [ "--filter", "server", "package" ], env);
        run("pnpm", [ "--filter", "desktop", "electron-forge:package" ], env);
    } finally {
        writeFileSync(BUILD_INFO, buildInfo);
    }
}

/** Fails before a build that every installed application would refuse. */
function checkPublicKey(publicKey: string) {
    const source = readFileSync(join(ROOT, "apps/server/src/services/desk_update.ts"), "utf-8");
    if (!source.includes(publicKey)) {
        throw new Error("The signing key does not belong to the public key in desk_update.ts.");
    }
}

function checkCommitted() {
    const changes = output("git", [ "status", "--porcelain", "--", ".", ":!.claude" ]);
    if (changes) {
        throw new Error(`Commit these changes first:\n${changes}`);
    }
}

function getNextRelease(ssh: string) {
    const manifest = output("ssh", [ ssh, "cat ~/apps/trilium/updates/release.json 2>/dev/null || true" ]);
    return manifest ? (JSON.parse(manifest) as { release: number }).release + 1 : 1;
}

function findOutput(directory: string, ending: string) {
    const names = readdirSync(join(ROOT, directory)).filter((name) => name.endsWith(ending));
    if (names.length !== 1) {
        throw new Error(`Expected one ${ending} in ${directory}, found ${names.length}.`);
    }
    return join(ROOT, directory, names[0]);
}

function hashFile(file: string) {
    return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function output(command: string, args: string[]) {
    return execFileSync(command, args, { cwd: ROOT }).toString().trim();
}

function run(command: string, args: string[], env = process.env) {
    execFileSync(command, args, { cwd: ROOT, env, stdio: "inherit" });
}

main(process.argv.slice(2));
