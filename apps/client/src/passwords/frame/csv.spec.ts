import { describe, expect, it } from "vitest";

import { getSiteName, parseLogins } from "./csv.js";

const NOW = "2026-12-26T00:00:00.000Z";

describe("importing passwords", () => {
    it("reads the file of Firefox", () => {
        const file = "\"url\",\"username\",\"password\",\"httpRealm\",\"formActionOrigin\",\"guid\",\"timeCreated\",\"timeLastUsed\",\"timePasswordChanged\"\r\n"
            + "\"https://www.example.com\",\"me\",\"a,\"\"b\"\"\nc\",,\"\",\"{1}\",\"1700000000000\",\"0\",\"1710000000000\"\r\n"
            + "\"https://empty.example\",\"me\",\"\",,\"\",\"{2}\",\"0\",\"0\",\"0\"\r\n";
        expect(parseLogins(file, NOW)).toEqual([ {
            title: "example.com", url: "https://www.example.com", username: "me", password: "a,\"b\"\nc", notes: "",
            created: new Date(1700000000000).toISOString(), modified: new Date(1710000000000).toISOString()
        } ]);
    });

    it("reads the files of Chrome, KeePassXC and Bitwarden", () => {
        const expected = { title: "Site", url: "https://a.b", username: "me", password: "pw", notes: "n", created: NOW, modified: NOW };
        for (const file of [
            "\uFEFFname,url,username,password,note\nSite,https://a.b,me,pw,n",
            "\"Group\",\"Title\",\"Username\",\"Password\",\"URL\",\"Notes\"\n\"Root\",\"Site\",\"me\",\"pw\",\"https://a.b\",\"n\"\n",
            "folder,type,name,notes,login_uri,login_username,login_password\n,login,Site,n,https://a.b,me,pw\n"
        ]) {
            expect(parseLogins(file, NOW)).toEqual([ expected ]);
        }
    });

    it("tells a file without passwords from one without rows", () => {
        expect(parseLogins("a,b\n1,2")).toBeUndefined();
        expect(parseLogins("")).toBeUndefined();
        expect(parseLogins("url,password\n")).toEqual([]);
    });

    it("names a site by its host", () => {
        expect([ "https://www.a.com/x", "b.com/login", "not an address", "" ].map(getSiteName))
            .toEqual([ "a.com", "b.com", "not an address", "" ]);
    });
});
