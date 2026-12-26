import type { Login } from "./vault.js";

/** The names that browsers and password managers give the columns of an exported file. */
const COLUMNS: Record<"title" | "url" | "username" | "password" | "notes", string[]> = {
    title: [ "name", "title", "account" ],
    url: [ "url", "login_uri", "website", "web site" ],
    username: [ "username", "login_username", "user name", "login name", "login" ],
    password: [ "password", "login_password" ],
    notes: [ "note", "notes", "comments", "extra" ]
};

/**
 * Reads the logins of a CSV file that Firefox, Chrome, KeePassXC or Bitwarden exported.
 *
 * @returns `undefined` when the file has no password column. Rows without a password are left out.
 */
export function parseLogins(text: string, now = new Date().toISOString()): Login[] | undefined {
    const [ header, ...rows ] = parseCsv(text.replace(/^\uFEFF/, ""));
    const names = (header ?? []).map((name) => name.trim().toLowerCase());
    const find = (column: keyof typeof COLUMNS) => names.findIndex((name) => COLUMNS[column].includes(name));
    const indexes = {
        title: find("title"), url: find("url"), username: find("username"), password: find("password"), notes: find("notes")
    };
    if (indexes.password < 0) return undefined;

    const created = names.indexOf("timecreated");
    const modified = names.indexOf("timepasswordchanged");
    return rows.filter((row) => row[indexes.password]).map((row) => {
        const url = row[indexes.url] ?? "";
        return {
            title: row[indexes.title]?.trim() || getSiteName(url),
            url,
            username: row[indexes.username] ?? "",
            password: row[indexes.password],
            notes: row[indexes.notes] ?? "",
            created: toDate(row[created]) ?? now,
            modified: toDate(row[modified]) ?? now
        };
    });
}

/** The host of an address without `www.`, or the text itself when it is not one. */
export function getSiteName(url: string) {
    try {
        return new URL(url.includes("://") ? url : `https://${url}`).hostname.replace(/^www\./, "") || url;
    } catch {
        return url;
    }
}

/** Rows of fields, where a quoted field can hold commas, line breaks and doubled quotes. */
export function parseCsv(text: string) {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let isQuoted = false;
    const endRow = () => {
        row.push(field);
        if (row.length > 1 || field) rows.push(row);
        row = [];
        field = "";
    };
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (isQuoted) {
            if (char !== "\"") field += char;
            else if (text[i + 1] === "\"") field += text[++i];
            else isQuoted = false;
        } else if (char === "\"" && !field) {
            isQuoted = true;
        } else if (char === ",") {
            row.push(field);
            field = "";
        } else if (char === "\n") {
            endRow();
        } else if (char !== "\r") {
            field += char;
        }
    }
    endRow();
    return rows;
}

/** Firefox writes its dates in milliseconds. */
function toDate(value: string | undefined) {
    const time = Number(value);
    return value && time > 0 && time < 8.64e15 ? new Date(time).toISOString() : undefined;
}
