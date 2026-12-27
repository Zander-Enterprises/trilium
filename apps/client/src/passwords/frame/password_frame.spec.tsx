import type { PasswordItem } from "@triliumnext/commons/src/lib/passwords.js";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real cost takes a second for each key.
vi.mock("@noble/hashes/argon2.js", async () => {
    const { sha256 } = await import("@noble/hashes/sha2.js");
    return { argon2idAsync: async (password: Uint8Array, salt: Uint8Array) => sha256(new Uint8Array([ ...password, ...salt ])) };
});

import { connect, getWebAddress, LOCK_AFTER_MS, PageContext, Passwords } from "./password_frame.js";
import type { FrameMessage } from "./protocol.js";

const MASTER = "correct horse battery";

let container: HTMLDivElement;
let stored: Map<string, PasswordItem>;
let sent: FrameMessage[];

/** Hands the stored envelopes to the frame, as after a sync. */
let tellItems: () => void;

/** Mounts the frame on a page that keeps the envelopes, as the server does. */
async function mount() {
    const port = { onmessage: null, postMessage } as unknown as MessagePort;
    const tell = (data: unknown) => port.onmessage?.({ data } as MessageEvent);
    tellItems = () => tell({ type: "items", items: [ ...stored.values() ] });
    function postMessage(message: FrameMessage) {
        sent.push(message);
        if (message.type === "open") return;
        if (message.type === "save") for (const item of message.items) stored.set(item.id, item);
        if (message.type === "delete") stored.delete(message.id);
        if (message.type === "deleteAll") stored.clear();
        tellItems();
        tell({ type: "done", requestId: message.requestId });
    }
    const page = connect({ strings: {}, canClearClipboard: true }, port, () => {});
    container = document.body.appendChild(document.createElement("div"));
    await act(async () => render(
        <PageContext.Provider value={page}><Passwords subscribe={page.subscribe} /></PageContext.Provider>, container
    ));
    await act(async () => tellItems());
}

async function fill(name: string, value: string) {
    const input = container.querySelector<HTMLInputElement>(`[name="${name}"]`);
    if (!input) throw new Error(`No field ${name}`);
    await act(async () => {
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

async function press(label: string) {
    const button = [ ...container.querySelectorAll("button") ].find(({ textContent }) => textContent?.startsWith(label));
    if (!button) throw new Error(`No button ${label} in ${container.textContent}`);
    await act(async () => button.click());
}

async function submit() {
    await act(async () => {
        container.querySelector("[role=form] input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
}

async function setUp() {
    await mount();
    await fill("master", MASTER);
    await fill("repeat", MASTER);
    await submit();
}

async function addLogin(url: string, username: string, password: string) {
    await press("add");
    await fill("url", url);
    await fill("username", username);
    await fill("password", password);
    await submit();
}

const titles = () => [ ...container.querySelectorAll(".list button span:first-child") ].map(({ textContent }) => textContent);

beforeEach(() => {
    stored = new Map();
    sent = [];
});

afterEach(async () => {
    await act(async () => render(null, container));
    container.remove();
    vi.useRealTimers();
});

describe("the Passwords frame", () => {
    it("asks for a long master password, typed twice", async () => {
        await mount();
        await fill("master", "short");
        await submit();
        expect(container.querySelector(".error")?.textContent).toBe("too_short");
        await fill("master", MASTER);
        await submit();
        expect(container.querySelector(".error")?.textContent).toBe("not_same");
        expect(stored.size).toBe(0);
    });

    it("saves, finds, shows, copies, edits and deletes a login, and sends nothing readable but the copy", async () => {
        await setUp();
        await addLogin("https://www.example.com", "me@example.com", "s3cret-value");
        await addLogin("https://other.org", "someone", "another-value");
        expect(titles()).toEqual([ "example.com", "other.org" ]);
        const saved = JSON.stringify([ ...stored.values() ]);
        for (const text of [ "example", "s3cret-value", "someone", MASTER ]) expect(saved).not.toContain(text);

        const search = container.querySelector<HTMLInputElement>("input[type=search]");
        if (!search) throw new Error("No search");
        await act(async () => {
            search.value = "ME@ exam";
            search.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(titles()).toEqual([ "example.com" ]);
        await press("example.com");
        expect(container.textContent).not.toContain("s3cret-value");
        await press("show");
        expect(container.querySelector(".secret")?.textContent).toBe("s3cret-value");
        await act(async () => [ ...container.querySelectorAll("button") ].filter((b) => b.textContent === "copy").at(-1)?.click());
        expect(sent.at(-1)).toMatchObject({ type: "copy", text: "s3cret-value" });
        await press("open");
        expect(sent.at(-1)).toEqual({ type: "open", url: "https://www.example.com/" });

        await press("edit");
        await fill("password", "changed-value");
        await submit();
        await press("show");
        expect(container.querySelector(".secret")?.textContent).toBe("changed-value");

        await press("delete");
        expect(stored.size).toBe(3);
        await act(async () => container.querySelector<HTMLElement>(".detail .actions .danger")?.click());
        expect(stored.size).toBe(2);
    });

    it("locks on request and when idle, and opens only with the master password", async () => {
        await setUp();
        await addLogin("a.com", "me", "value");
        await press("lock");
        expect(container.textContent).not.toContain("a.com");
        await fill("master", "wrong password");
        await submit();
        expect(container.querySelector(".error")?.textContent).toBe("wrong_password");
        vi.useFakeTimers({ toFake: [ "Date", "setInterval", "clearInterval" ] });
        await fill("master", MASTER);
        await submit();
        expect(titles()).toEqual([ "a.com" ]);

        await act(async () => void vi.advanceTimersByTime(LOCK_AFTER_MS - 10_000));
        expect(titles()).toEqual([ "a.com" ]);
        await act(async () => void vi.advanceTimersByTime(20_000));
        expect(container.querySelector("[name=master]")).not.toBeNull();
        expect(titles()).toEqual([]);
    });

    it("changes the master password only with the current one", async () => {
        await setUp();
        await addLogin("a.com", "me", "value");
        const change = async (current: string) => {
            await fill("current", current);
            await fill("master", "a new master password");
            await fill("repeat", "a new master password");
            await submit();
        };
        await press("change_master");
        await change("wrong password");
        expect(container.querySelector(".error")?.textContent).toBe("wrong_password");
        await change(MASTER);
        await press("lock");
        await fill("master", "a new master password");
        await submit();
        expect(titles()).toEqual([ "a.com" ]);
    });

    it("counts the passwords of a second key that this master password does not open", async () => {
        await setUp();
        await addLogin("first.com", "me", "value");
        const first = stored;
        await act(async () => render(null, container));
        container.remove();
        stored = new Map();
        await mount();
        await fill("master", "a second password");
        await fill("repeat", "a second password");
        await submit();
        await addLogin("second.com", "me", "value");
        for (const [ id, item ] of first) stored.set(id, item);
        await act(async () => render(null, container));
        container.remove();
        await mount();
        await fill("master", "a second password");
        await submit();
        expect(titles()).toEqual([ "second.com" ]);
        expect(container.querySelector(".notice")?.textContent).toBe("unreadable");
    });

    it("closes when another device started over, so nothing is locked with a deleted key", async () => {
        await setUp();
        await addLogin("a.com", "me", "value");
        stored.clear();
        await act(async () => tellItems());
        expect(container.querySelector("[name=repeat]")).not.toBeNull();

        await fill("master", "a second password");
        await fill("repeat", "a second password");
        await submit();
        expect(container.querySelector(".vault")).not.toBeNull();
        expect(titles()).toEqual([]);
    });

    it("opens websites only", () => {
        expect([ "example.com", "http://a.b/c", "javascript:alert(1)", "file:///etc/passwd", "" ].map(getWebAddress))
            .toEqual([ "https://example.com/", "http://a.b/c", undefined, undefined, undefined ]);
    });
});
