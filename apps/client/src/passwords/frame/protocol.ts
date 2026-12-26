import type { PasswordItem } from "@triliumnext/commons/src/lib/passwords.js";

/** The texts of the frame, by the last part of their keys under `passwords`. The frame cannot load translations. */
export type PasswordStrings = Record<string, string>;

/** What the page tells the frame, which never includes anything readable. */
export type HostMessage =
    | { type: "items", items: PasswordItem[] }
    | { type: "theme", css: string }
    | { type: "done", requestId: number, error?: string };

export interface FrameInit {
    type: "init";
    strings: PasswordStrings;
    css: string;
    /** Whether the page copies text itself and clears it again, as the desktop application can. */
    canClearClipboard: boolean;
}

/** What the frame asks of the page. Only `copy` carries a readable value, the one the person copied. */
export type FrameRequest =
    | { type: "save", items: PasswordItem[] }
    | { type: "delete", id: string }
    | { type: "deleteAll" }
    | { type: "copy", text: string };

export type FrameMessage = (FrameRequest & { requestId: number }) | { type: "open", url: string };
