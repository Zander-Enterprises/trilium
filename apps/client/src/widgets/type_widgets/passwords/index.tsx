import "./index.css";

import type { EntityChange, WebSocketMessage } from "@triliumnext/commons";
import { type PasswordItem, PASSWORDS_NOTE_ID } from "@triliumnext/commons/src/lib/passwords.js";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import type { FrameInit, FrameMessage, HostMessage } from "../../../passwords/frame/protocol";
import { buildFrameDocument } from "../../../plugins/plugin_sandbox";
import { t } from "../../../services/i18n";
import server from "../../../services/server";
import { subscribeToMessages, unsubscribeToMessage } from "../../../services/ws";
import { useTriliumEvent } from "../../react/hooks/events";
import { readThemeVariables } from "../PluginFrame";

/** How long a copied password stays on the clipboard of the desktop application. */
const CLEAR_CLIPBOARD_MS = 30_000;

/**
 * The Passwords page, a tool note in a tab. All that is readable stays in a sealed frame
 * (`passwords/frame/password_frame.tsx`), out of reach of the scripts of the app. This component
 * stores the envelopes that the frame hands out, and closing it locks the passwords.
 */
export default function PasswordsPage() {
    const [ html, setHtml ] = useState<string>();
    const portRef = useRef<MessagePort | undefined>(undefined);
    useEffect(() => {
        void import("virtual:password-frame").then((runtime) => setHtml(buildFrameDocument(runtime.default, [])));
        return () => portRef.current?.close();
    }, []);

    const post = useCallback((message: HostMessage) => portRef.current?.postMessage(message), []);
    const sendItems = useCallback(async () => {
        const { items } = await server.get<{ items: PasswordItem[] }>("passwords");
        post({ type: "items", items });
    }, [ post ]);

    // `entitiesReloaded` leaves out the changes of notes that froca has not loaded, as these are.
    useEffect(() => {
        const onMessage = (message: WebSocketMessage) => {
            if (message.type !== "frontend-update" || !changesPasswords(message.data.entityChanges)) return;
            void sendItems();
        };
        subscribeToMessages(onMessage);
        return () => unsubscribeToMessage(onMessage);
    }, [ sendItems ]);
    useTriliumEvent("frocaReloaded", () => void sendItems());
    useTriliumEvent("themeChanged", () => post({ type: "theme", css: getThemeCss() }));

    const receive = async (message: FrameMessage) => {
        if (message.type === "open") {
            if (/^https?:\/\//.test(message.url)) window.open(message.url, "_blank", "noopener,noreferrer");
            return;
        }
        const { requestId } = message;
        try {
            await answer(message);
            if (message.type !== "copy") await sendItems();
            post({ type: "done", requestId });
        } catch {
            post({ type: "done", requestId, error: t("passwords.failed") });
        }
    };

    return (
        <div className="passwords-page">
            {html && (
                <iframe
                    title={t("passwords.title")}
                    sandbox="allow-scripts"
                    srcdoc={html}
                    onLoad={(e) => {
                        const frame = (e.currentTarget as HTMLIFrameElement).contentWindow?.[0];
                        // The document loads once. A second load means that the frame went elsewhere.
                        if (portRef.current || !frame) return;
                        const { port1, port2 } = new MessageChannel();
                        port1.onmessage = ({ data }: MessageEvent<FrameMessage>) => void receive(data);
                        portRef.current = port1;
                        const init: FrameInit = {
                            type: "init", strings: getStrings(), css: getThemeCss(),
                            canClearClipboard: !!window.electronApi?.clipboard.writeSecret
                        };
                        frame.postMessage(init, "*", [ port2 ]);
                        void sendItems();
                    }}
                />
            )}
        </div>
    );
}

function answer(message: Exclude<FrameMessage, { type: "open" }>): Promise<unknown> | undefined {
    switch (message.type) {
        case "save": return server.put("passwords", { items: message.items });
        case "delete": return server.remove(`passwords/${message.id}`);
        case "deleteAll": return server.remove("passwords");
        case "copy": return window.electronApi?.clipboard.writeSecret(message.text, CLEAR_CLIPBOARD_MS);
    }
}

/** Whether the changes touch a stored envelope: its note, or its branch under the Passwords note. */
export function changesPasswords(changes: Pick<EntityChange, "entityName" | "entityId">[]) {
    return changes.some(({ entityName, entityId }) => (
        (entityName === "notes" && /^_password(Key)?_/.test(entityId))
        || (entityName === "branches" && entityId.startsWith(`${PASSWORDS_NOTE_ID}_`))
    ));
}

function getThemeCss() {
    return `:root { ${readThemeVariables()} }`;
}

/** The texts of the frame. A placeholder is left in place, since the frame fills it in. */
function getStrings() {
    return {
        add: t("passwords.add"),
        back: t("passwords.back"),
        cancel: t("passwords.cancel"),
        change_action: t("passwords.change_action"),
        change_intro: t("passwords.change_intro"),
        change_master: t("passwords.change_master"),
        copied: t("passwords.copied"),
        copy: t("passwords.copy"),
        copy_failed: t("passwords.copy_failed"),
        current_password: t("passwords.current_password"),
        delete: t("passwords.delete"),
        delete_confirm: t("passwords.delete_confirm"),
        edit: t("passwords.edit"),
        empty: t("passwords.empty"),
        forgot: t("passwords.forgot"),
        forgot_intro: t("passwords.forgot_intro"),
        forgot_title: t("passwords.forgot_title"),
        generate: t("passwords.generate"),
        hide: t("passwords.hide"),
        import: t("passwords.import"),
        import_done: t("passwords.import_done", { added: "{{added}}", skipped: "{{skipped}}" }),
        import_intro: t("passwords.import_intro"),
        import_no_passwords: t("passwords.import_no_passwords"),
        lock: t("passwords.lock"),
        locked_title: t("passwords.locked_title"),
        master_password: t("passwords.master_password"),
        modified: t("passwords.modified", { date: "{{date}}" }),
        name: t("passwords.name"),
        no_results: t("passwords.no_results"),
        not_same: t("passwords.not_same"),
        notes: t("passwords.notes"),
        open: t("passwords.open"),
        password: t("passwords.password"),
        password_missing: t("passwords.password_missing"),
        repeat_password: t("passwords.repeat_password"),
        save: t("passwords.save"),
        search: t("passwords.search"),
        setup_action: t("passwords.setup_action"),
        setup_intro: t("passwords.setup_intro"),
        setup_title: t("passwords.setup_title"),
        show: t("passwords.show"),
        start_over: t("passwords.start_over"),
        too_short: t("passwords.too_short", { length: "{{length}}" }),
        unlock: t("passwords.unlock"),
        unreadable: t("passwords.unreadable", { total: "{{total}}" }),
        untitled: t("passwords.untitled"),
        username: t("passwords.username"),
        website: t("passwords.website"),
        working: t("passwords.working"),
        wrong_password: t("passwords.wrong_password")
    };
}
