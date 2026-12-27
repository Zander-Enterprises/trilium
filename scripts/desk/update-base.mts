/**
 * Merges the latest stable Trilium into the current branch: `pnpm desk:update-base`. `--check` only
 * says whether there is one. A merge with conflicts is left open, for them to be resolved.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "../..");
const UPSTREAM = "https://github.com/TriliumNext/Trilium.git";

function main(argv: string[]) {
    const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"));
    const latest = getLatestVersion(git("ls-remote", "--tags", "--refs", UPSTREAM, "v*"));
    if (compare(latest, version) <= 0) {
        console.log(`Desk is on the latest Trilium, ${version}.`);
        return;
    }
    console.log(`Trilium ${latest} is out; Desk is on ${version}.`);
    if (argv.includes("--check")) {
        return;
    }

    if (git("status", "--porcelain", "--", ".", ":!.claude")) {
        throw new Error("Commit your changes first.");
    }
    git("fetch", "--no-tags", UPSTREAM, `refs/tags/v${latest}`);
    const merge = spawnSync("git", [
        "merge", "--no-ff", "-m", `chore(desk): update to Trilium ${latest}`, "FETCH_HEAD"
    ], { cwd: ROOT, stdio: "inherit" });
    if (merge.status !== 0) {
        console.log("\nResolve these files, then commit:\n"
            + git("diff", "--name-only", "--diff-filter=U"));
        process.exitCode = 1;
        return;
    }
    console.log("Merged. Next: pnpm install, pnpm typecheck, then pnpm desk:release.");
}

function getLatestVersion(refs: string) {
    const versions = [ ...refs.matchAll(/refs\/tags\/v(\d+\.\d+\.\d+)$/gm) ].map((match) => match[1]);
    const latest = versions.sort(compare).at(-1);
    if (!latest) {
        throw new Error("No release of Trilium was found.");
    }
    return latest;
}

function compare(a: string, b: string) {
    return a.localeCompare(b, "en", { numeric: true });
}

function git(...args: string[]) {
    return execFileSync("git", args, { cwd: ROOT }).toString().trim();
}

main(process.argv.slice(2));
