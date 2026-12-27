/**
 * @module
 * The script of the sealed frame of the Passwords page. The `plugin-frame` Vite plugin builds it
 * into one file (`virtual:password-frame`), so it must import nothing of the app. The frame has no
 * origin and can make no request: it hands envelopes to the page, `widgets/type_widgets/passwords`,
 * which stores them.
 */
import type { PasswordItem, SealedEntry, SealedKey } from "@triliumnext/commons/src/lib/passwords.js";
import { type ComponentChildren, createContext, render } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";

import { whenInitialized } from "../../plugins/frame/plugin_frame_start.js";
import { getSiteName, parseLogins } from "./csv.js";
import type { FrameInit, FrameMessage, FrameRequest, HostMessage, PasswordStrings } from "./protocol.js";
import { FRAME_STYLES } from "./styles.js";
import { createEntryId, createKey, generatePassword, type Keys, type Login, openKey, openLogin, sealKey, sealLogin } from "./vault.js";

export const MIN_MASTER_LENGTH = 10;
/** How long the page stays open without a key press, a click or a scroll. */
export const LOCK_AFTER_MS = 10 * 60_000;

/** What the list shows of a login. The password and the notes stay encrypted until they are needed. */
type Row = Pick<Login, "title" | "url" | "username"> & { id: string, sealed: SealedEntry };

interface Page {
    text(key: string, values?: Record<string, string | number>): string;
    /** Resolves once the page did what was asked, and rejects when it could not. */
    request(request: FrameRequest): Promise<void>;
    copy(text: string): Promise<void>;
    open(url: string): void;
}

export const PageContext = createContext<Page | null>(null);

function usePage() {
    const page = useContext(PageContext);
    if (!page) throw new Error("The frame has no page.");
    return page;
}

whenInitialized((init: FrameInit, port) => {
    const style = document.createElement("style");
    const theme = document.createElement("style");
    style.textContent = FRAME_STYLES;
    theme.textContent = init.css;
    document.head.append(theme, style);
    const root = document.createElement("div");
    root.id = "app";
    document.body.append(root);

    const page = connect(init, port, (css) => { theme.textContent = css; });
    render(<PageContext.Provider value={page}><Passwords subscribe={page.subscribe} /></PageContext.Provider>, root);
});

/** The page's side of the port, for the components. */
export function connect(init: Pick<FrameInit, "strings" | "canClearClipboard">, port: MessagePort, setTheme: (css: string) => void) {
    const requests = new Map<number, { resolve(): void, reject(error: Error): void }>();
    let nextId = 0;
    let items: PasswordItem[] | undefined;
    let listener: ((items: PasswordItem[]) => void) | undefined;
    const post = (message: FrameMessage) => port.postMessage(message);

    port.onmessage = ({ data }: MessageEvent<HostMessage>) => {
        if (data.type === "theme") setTheme(data.css);
        if (data.type === "items") {
            items = data.items;
            listener?.(items);
        }
        if (data.type === "done") {
            const request = requests.get(data.requestId);
            requests.delete(data.requestId);
            if (data.error === undefined) request?.resolve();
            else request?.reject(new Error(data.error));
        }
    };

    const request = (message: FrameRequest) => new Promise<void>((resolve, reject) => {
        const requestId = nextId++;
        requests.set(requestId, { resolve, reject });
        post({ ...message, requestId });
    });
    return {
        request,
        text: (key: string, values: Record<string, string | number> = {}) => format(init.strings, key, values),
        copy: (text: string) => (init.canClearClipboard ? request({ type: "copy", text }) : copyInFrame(text)),
        open: (url: string) => post({ type: "open", url }),
        subscribe(onItems: (items: PasswordItem[]) => void) {
            listener = onItems;
            if (items) onItems(items);
        }
    };
}

function format(strings: PasswordStrings, key: string, values: Record<string, string | number>) {
    return (strings[key] ?? key).replace(/\{\{(\w+)\}\}/g, (whole, name: string) => String(values[name] ?? whole));
}

/** The clipboard API needs an origin, which the frame does not have. */
async function copyInFrame(text: string) {
    const onCopy = (event: ClipboardEvent) => {
        event.clipboardData?.setData("text/plain", text);
        event.preventDefault();
    };
    document.addEventListener("copy", onCopy, { once: true });
    const isCopied = document.execCommand("copy");
    document.removeEventListener("copy", onCopy);
    if (!isCopied) throw new Error("copy");
}

/** The page: set up the master password, unlock, or the opened list. */
export function Passwords({ subscribe }: { subscribe(onItems: (items: PasswordItem[]) => void): void }) {
    const [ items, setItems ] = useState<PasswordItem[]>();
    const [ keys, setKeys ] = useState<Keys>();
    useEffect(() => subscribe(setItems), [ subscribe ]);

    const lock = useCallback(() => setKeys((opened) => {
        for (const key of opened?.values() ?? []) key.fill(0);
        return undefined;
    }), []);
    useIdleLock(!!keys, lock);

    const sealedKeys = useMemo(() => (items ?? [])
        .map(({ sealed }) => sealed).filter((sealed): sealed is SealedKey => sealed.kind === "key"), [ items ]);
    // Another device started over. A login locked with a deleted key could never be opened again.
    const isKeyDeleted = [ ...keys?.keys() ?? [] ].some((id) => !sealedKeys.some(({ keyId }) => keyId === id));
    useEffect(() => {
        if (isKeyDeleted) lock();
    }, [ isKeyDeleted, lock ]);

    if (!items) return null;
    if (keys?.size && !isKeyDeleted) return <Vault items={items} sealedKeys={sealedKeys} keys={keys} lock={lock} />;
    if (sealedKeys.length === 0) return <Setup onOpen={setKeys} />;
    return <Unlock sealedKeys={sealedKeys} onOpen={setKeys} />;
}

/** Locks after a time without input. The clock also counts the time that the computer slept. */
function useIdleLock(isOpen: boolean, lock: () => void) {
    useEffect(() => {
        if (!isOpen) return;
        let last = Date.now();
        const check = () => {
            if (Date.now() - last >= LOCK_AFTER_MS) lock();
        };
        const onInput = () => {
            check();
            last = Date.now();
        };
        const events = [ "keydown", "pointerdown", "wheel", "touchmove" ];
        for (const name of events) addEventListener(name, onInput, { capture: true, passive: true });
        const timer = setInterval(check, 5_000);
        return () => {
            clearInterval(timer);
            for (const name of events) removeEventListener(name, onInput, { capture: true });
        };
    }, [ isOpen, lock ]);
}

function Setup({ onOpen }: { onOpen(keys: Keys): void }) {
    const { text, request } = usePage();
    return (
        <NewMasterPassword
            title={text("setup_title")} intro={text("setup_intro")} action={text("setup_action")}
            onSubmit={async (master) => {
                const { keyId, key, item } = await createKey(master);
                await request({ type: "save", items: [ item ] });
                onOpen(new Map([ [ keyId, key ] ]));
            }}
        />
    );
}

function NewMasterPassword({ title, intro, action, onSubmit, onCancel, children }: {
    title: string, intro: string, action: string,
    onSubmit(master: string): Promise<void>, onCancel?(): void, children?: ComponentChildren
}) {
    const { text } = usePage();
    const [ master, setMaster ] = useState("");
    const [ repeated, setRepeated ] = useState("");
    const { run, isBusy, error, setError } = useAction();
    return (
        <Form className="gate" onSubmit={() => {
            if (master.length < MIN_MASTER_LENGTH) setError(text("too_short", { length: MIN_MASTER_LENGTH }));
            else if (master !== repeated) setError(text("not_same"));
            else void run(() => onSubmit(master));
        }}>
            <h2>{title}</h2>
            <p className="muted">{intro}</p>
            {children}
            <PasswordInput label={text("master_password")} value={master} onChange={setMaster} name="master" autoFocus={!children} />
            <PasswordInput label={text("repeat_password")} value={repeated} onChange={setRepeated} name="repeat" />
            <ErrorText error={error} />
            <button type="submit" className="primary" disabled={isBusy}>{isBusy ? text("working") : action}</button>
            {onCancel && <button type="button" onClick={onCancel}>{text("cancel")}</button>}
        </Form>
    );
}

function Unlock({ sealedKeys, onOpen }: { sealedKeys: SealedKey[], onOpen(keys: Keys): void }) {
    const { text, request } = usePage();
    const [ master, setMaster ] = useState("");
    const [ isForgotten, setForgotten ] = useState(false);
    const { run, isBusy, error, setError } = useAction();

    if (isForgotten) return (
        <div className="gate">
            <h2>{text("forgot_title")}</h2>
            <p>{text("forgot_intro")}</p>
            <ErrorText error={error} />
            <button className="danger" disabled={isBusy} onClick={() => void run(() => request({ type: "deleteAll" }))}>
                {text("start_over")}
            </button>
            <button onClick={() => setForgotten(false)}>{text("cancel")}</button>
        </div>
    );
    return (
        <Form className="gate" onSubmit={() => {
            void run(async () => {
                const keys = await openKeys(sealedKeys, master);
                setMaster("");
                if (keys.size) onOpen(keys);
                else setError(text("wrong_password"));
            });
        }}>
            <h2>{text("locked_title")}</h2>
            <PasswordInput label={text("master_password")} value={master} onChange={setMaster} name="master" autoFocus />
            <ErrorText error={error} />
            <button type="submit" className="primary" disabled={isBusy || !master}>{isBusy ? text("working") : text("unlock")}</button>
            <button type="button" className="link muted" onClick={() => setForgotten(true)}>{text("forgot")}</button>
        </Form>
    );
}

async function openKeys(sealedKeys: SealedKey[], master: string) {
    const keys: Keys = new Map();
    for (const sealed of sealedKeys) {
        const key = await openKey(sealed, master);
        if (key) keys.set(sealed.keyId, key);
    }
    return keys;
}

type View = { type: "none" | "add" | "import" | "master" } | { type: "show" | "edit", id: string };

function Vault({ items, sealedKeys, keys, lock }: { items: PasswordItem[], sealedKeys: SealedKey[], keys: Keys, lock(): void }) {
    const { text, request } = usePage();
    const [ query, setQuery ] = useState("");
    const [ view, setView ] = useState<View>({ type: "none" });
    const { rows, unreadable } = useMemo(() => readRows(items, keys), [ items, keys ]);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = rows.filter(({ title, url, username }) => {
        const searched = `${title} ${url} ${username}`.toLowerCase();
        return words.every((word) => searched.includes(word));
    });
    const row = "id" in view ? rows.find(({ id }) => id === view.id) : undefined;
    const login = row && openLogin(row.id, row.sealed, keys);
    // The first key locks new logins, on every device the same one.
    const keyId = [ ...keys.keys() ].sort()[0];
    const save = async (logins: { id: string, login: Login }[]) => {
        const key = keys.get(keyId);
        if (!key) throw new Error("locked");
        await request({ type: "save", items: logins.map(({ id, login }) => sealLogin(id, login, keyId, key)) });
    };

    if (view.type === "master") return (
        <ChangeMaster sealedKeys={sealedKeys} keys={keys} onClose={() => setView({ type: "none" })} />
    );
    return (
        <div className="vault">
            <div className="toolbar">
                <input
                    type="search" value={query} placeholder={text("search")} aria-label={text("search")} autocomplete="off"
                    onInput={(e) => setQuery(e.currentTarget.value)}
                />
                <button className="primary" onClick={() => setView({ type: "add" })}>{text("add")}</button>
                <button onClick={() => setView({ type: "import" })}>{text("import")}</button>
                <button onClick={() => setView({ type: "master" })}>{text("change_master")}</button>
                <button onClick={lock}>{text("lock")}</button>
            </div>
            {unreadable > 0 && <p className="notice muted">{text("unreadable", { total: unreadable })}</p>}
            <div className={`panes ${view.type === "none" ? "" : "is-open"}`}>
                <ul className="list">
                    {shown.map(({ id, title, username }) => (
                        <li key={id}>
                            <button aria-current={row?.id === id} onClick={() => setView({ type: "show", id })}>
                                <span>{title || text("untitled")}</span>
                                <span className="muted">{username}</span>
                            </button>
                        </li>
                    ))}
                    {shown.length === 0 && <li className="empty muted">{text(rows.length ? "no_results" : "empty")}</li>}
                </ul>
                <div className="detail">
                    {view.type !== "none" && (
                        <button className="back" onClick={() => setView({ type: "none" })}>{text("back")}</button>
                    )}
                    {view.type === "add" && (
                        <LoginForm
                            onCancel={() => setView({ type: "none" })}
                            onSave={async (login) => {
                                const id = createEntryId();
                                await save([ { id, login } ]);
                                setView({ type: "show", id });
                            }}
                        />
                    )}
                    {view.type === "edit" && row && login && (
                        <LoginForm
                            key={row.id} login={login}
                            onCancel={() => setView({ type: "show", id: row.id })}
                            onSave={async (login) => {
                                await save([ { id: row.id, login } ]);
                                setView({ type: "show", id: row.id });
                            }}
                        />
                    )}
                    {view.type === "show" && row && login && (
                        <LoginDetail
                            key={row.id} login={login}
                            onEdit={() => setView({ type: "edit", id: row.id })}
                            onDelete={async () => {
                                await request({ type: "delete", id: row.id });
                                setView({ type: "none" });
                            }}
                        />
                    )}
                    {view.type === "import" && (
                        <Import
                            isKnown={createDuplicateCheck(rows, keys)}
                            onImport={(logins) => save(logins.map((login) => ({ id: createEntryId(), login })))}
                        />
                    )}
                </div>
            </div>
        </div>
    );
}

function readRows(items: PasswordItem[], keys: Keys) {
    const rows: Row[] = [];
    let unreadable = 0;
    for (const { id, sealed } of items) {
        if (sealed.kind !== "entry") continue;
        const login = openLogin(id, sealed, keys);
        if (login) rows.push({ id, sealed, title: login.title, url: login.url, username: login.username });
        else unreadable++;
    }
    rows.sort((a, b) => a.title.localeCompare(b.title) || a.username.localeCompare(b.username));
    return { rows, unreadable };
}

function LoginDetail({ login, onEdit, onDelete }: { login: Login, onEdit(): void, onDelete(): Promise<void> }) {
    const { text, open } = usePage();
    const [ isShown, setShown ] = useState(false);
    const [ isDeleting, setDeleting ] = useState(false);
    const { run, isBusy, error } = useAction();
    const address = getWebAddress(login.url);
    return <>
        <div className="heading">
            <h2>{login.title || text("untitled")}</h2>
            <button onClick={onEdit}>{text("edit")}</button>
            <button className="danger" onClick={() => setDeleting(true)}>{text("delete")}</button>
        </div>
        {isDeleting && (
            <div className="field">
                <p>{text("delete_confirm")}</p>
                <div className="actions">
                    <button className="danger" disabled={isBusy} onClick={() => void run(onDelete)}>{text("delete")}</button>
                    <button onClick={() => setDeleting(false)}>{text("cancel")}</button>
                </div>
            </div>
        )}
        <ErrorText error={error} />
        <div className="fields">
            {login.url && (
                <Field label={text("website")}>
                    <span>{login.url}</span>
                    {address && <button onClick={() => open(address)}>{text("open")}</button>}
                </Field>
            )}
            {login.username && (
                <Field label={text("username")}>
                    <span>{login.username}</span>
                    <CopyButton value={login.username} />
                </Field>
            )}
            <Field label={text("password")}>
                <span className="secret">{isShown ? login.password : "••••••••••"}</span>
                <button onClick={() => setShown(!isShown)}>{text(isShown ? "hide" : "show")}</button>
                <CopyButton value={login.password} />
            </Field>
            {login.notes && <Field label={text("notes")}><span className="notes">{login.notes}</span></Field>}
            <p className="muted">{text("modified", { date: new Date(login.modified).toLocaleDateString() })}</p>
        </div>
    </>;
}

/** The address as one that a browser can open, or `undefined` for anything but a website. */
export function getWebAddress(url: string) {
    try {
        const address = new URL(url.includes("://") ? url : `https://${url}`);
        return [ "http:", "https:" ].includes(address.protocol) ? address.href : undefined;
    } catch {
        return undefined;
    }
}

function LoginForm({ login, onSave, onCancel }: { login?: Login, onSave(login: Login): Promise<void>, onCancel(): void }) {
    const { text } = usePage();
    const [ fields, setFields ] = useState({
        title: login?.title ?? "", url: login?.url ?? "", username: login?.username ?? "",
        password: login?.password ?? "", notes: login?.notes ?? ""
    });
    const [ isShown, setShown ] = useState(false);
    const { run, isBusy, error, setError } = useAction();
    const set = (name: keyof typeof fields) => (e: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => {
        const { value } = e.currentTarget;
        setFields((known) => ({ ...known, [name]: value }));
    };
    return (
        <Form onSubmit={() => {
            if (!fields.password) {
                setError(text("password_missing"));
                return;
            }
            const now = new Date().toISOString();
            void run(() => onSave({
                ...fields, title: fields.title.trim() || getSiteName(fields.url), created: login?.created ?? now, modified: now
            }));
        }}>
            <h2>{text(login ? "edit" : "add")}</h2>
            <label className="field">{text("website")}
                <input name="url" value={fields.url} onInput={set("url")} placeholder="https://" autofocus={!login} />
            </label>
            <label className="field">{text("name")}
                <input name="title" value={fields.title} onInput={set("title")} placeholder={getSiteName(fields.url)} />
            </label>
            <label className="field">{text("username")}
                <input name="username" value={fields.username} onInput={set("username")} />
            </label>
            <Field label={text("password")}>
                <input
                    name="password" className="secret" aria-label={text("password")}
                    value={fields.password} onInput={set("password")} autocomplete="new-password" spellcheck={false}
                    {...(isShown ? { type: "text" as const } : { type: "password" as const })}
                />
                <button type="button" onClick={() => setShown(!isShown)}>{text(isShown ? "hide" : "show")}</button>
                <button type="button" onClick={() => {
                    setFields((known) => ({ ...known, password: generatePassword() }));
                    setShown(true);
                }}>{text("generate")}</button>
            </Field>
            <label className="field">{text("notes")}
                <textarea name="notes" value={fields.notes} onInput={set("notes")} />
            </label>
            <ErrorText error={error} />
            <div className="actions">
                <button type="submit" className="primary" disabled={isBusy}>{text("save")}</button>
                <button type="button" onClick={onCancel}>{text("cancel")}</button>
            </div>
        </Form>
    );
}

function Import({ isKnown, onImport }: { isKnown(login: Login): boolean, onImport(logins: Login[]): Promise<void> }) {
    const { text } = usePage();
    const [ result, setResult ] = useState("");
    const { run, isBusy, error, setError } = useAction();
    return (
        <div className="fields">
            <h2>{text("import")}</h2>
            <p>{text("import_intro")}</p>
            <input
                type="file" accept=".csv,text/csv" aria-label={text("import")} disabled={isBusy}
                onChange={(e) => {
                    const input = e.currentTarget;
                    const file = input.files?.[0];
                    if (!file) return;
                    setResult("");
                    void run(async () => {
                        const logins = parseLogins(await file.text());
                        input.value = "";
                        if (!logins) {
                            setError(text("import_no_passwords"));
                            return;
                        }
                        const added = logins.filter((login) => !isKnown(login));
                        if (added.length) await onImport(added);
                        setResult(text("import_done", { added: added.length, skipped: logins.length - added.length }));
                    });
                }}
            />
            <ErrorText error={error} />
            {isBusy && <p>{text("working")}</p>}
            {result && <p role="status">{result}</p>}
        </div>
    );
}

/** Finds logins that are saved already, or that the file holds twice. */
function createDuplicateCheck(rows: Row[], keys: Keys) {
    let known: Set<string> | undefined;
    const toKey = ({ url, username, password }: Login) => JSON.stringify([ url, username, password ]);
    return (login: Login) => {
        known ??= new Set(rows.map(({ id, sealed }) => openLogin(id, sealed, keys)).filter((saved) => !!saved).map(toKey));
        const key = toKey(login);
        if (known.has(key)) return true;
        known.add(key);
        return false;
    };
}

/** Asks for the current master password, then locks the opened keys with a new one. */
function ChangeMaster({ sealedKeys, keys, onClose }: { sealedKeys: SealedKey[], keys: Keys, onClose(): void }) {
    const { text, request } = usePage();
    const [ current, setCurrent ] = useState("");
    return (
        <NewMasterPassword
            title={text("change_master")} intro={text("change_intro")} action={text("change_action")} onCancel={onClose}
            onSubmit={async (master) => {
                const opened = sealedKeys.filter(({ keyId }) => keys.has(keyId));
                if ((await openKeys(opened, current)).size !== opened.length) throw new Error(text("wrong_password"));
                const items: PasswordItem[] = [];
                for (const [ keyId, key ] of keys) items.push(await sealKey(keyId, key, master));
                await request({ type: "save", items });
                onClose();
            }}
        >
            <PasswordInput label={text("current_password")} value={current} onChange={setCurrent} name="current" autoFocus />
        </NewMasterPassword>
    );
}

/** A form without the element: the sandbox of the frame lets no form submit, not even to a script. */
function Form({ className = "form", onSubmit, children }: { className?: string, onSubmit(): void, children: ComponentChildren }) {
    return (
        <div
            className={className} role="form"
            onKeyDown={(e) => {
                if (e.key !== "Enter" || e.isComposing || !(e.target instanceof HTMLInputElement)) return;
                e.preventDefault();
                onSubmit();
            }}
            onClick={(e) => {
                if (e.target instanceof Element && e.target.closest("button[type=submit]")) onSubmit();
            }}
        >
            {children}
        </div>
    );
}

function CopyButton({ value }: { value: string }) {
    const { text, copy } = usePage();
    const [ label, setLabel ] = useState("copy");
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(timer.current), []);
    return (
        <button aria-live="polite" onClick={() => {
            const show = (result: string) => {
                setLabel(result);
                clearTimeout(timer.current);
                timer.current = setTimeout(() => setLabel("copy"), 2_000);
            };
            copy(value).then(() => show("copied"), () => show("copy_failed"));
        }}>{text(label)}</button>
    );
}

function PasswordInput({ label, value, onChange, name, autoFocus }: {
    label: string, value: string, onChange(value: string): void, name: string, autoFocus?: boolean
}) {
    const ref = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (autoFocus) ref.current?.focus();
    }, [ autoFocus ]);
    return (
        <label className="field">{label}
            <input
                ref={ref} type="password" name={name} value={value} autocomplete="off" spellcheck={false}
                onInput={(e) => onChange(e.currentTarget.value)}
            />
        </label>
    );
}

function Field({ label, children }: { label: string, children: ComponentChildren }) {
    return <div className="field"><span className="muted">{label}</span><div className="value">{children}</div></div>;
}

function ErrorText({ error }: { error: string }) {
    return error ? <p className="error" role="alert">{error}</p> : null;
}

/** Runs one action at a time, and keeps why the last one failed. */
function useAction() {
    const [ isBusy, setBusy ] = useState(false);
    const [ error, setError ] = useState("");
    const isRunning = useRef(false);
    const run = async (action: () => Promise<void>) => {
        if (isRunning.current) return;
        isRunning.current = true;
        setBusy(true);
        setError("");
        try {
            await action();
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            isRunning.current = false;
            setBusy(false);
        }
    };
    return { run, isBusy, error, setError };
}
