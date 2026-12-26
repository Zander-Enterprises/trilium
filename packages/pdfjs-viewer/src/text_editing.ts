import type { TextDocument, TextEngineAssets } from "./text/engine";
import {
    fromPage, getLineSize, isSameStyle, readBlock, type StyledChar, type TextBlock, type TextStyle, toPage
} from "./text/layout";
import {
    addBlankPageButton, announceModified, announcePageEditor, serializeDocument, setEditedDocument
} from "./page_editing";

type TextEngine = typeof import("./text/engine");
type StylePatch = Partial<Pick<TextStyle, "bold" | "italic" | "size" | "color">>;

const FONT_STACKS: Record<TextStyle["family"], string> = {
    sans: "Arial, 'Liberation Sans', Helvetica, sans-serif",
    serif: "'Times New Roman', 'Liberation Serif', Times, serif",
    mono: "'Courier New', 'Liberation Mono', Courier, monospace"
};
const DEFAULT_STYLE: TextStyle = {
    font: 0, family: "sans", bold: false, italic: false, size: 12, stretch: 1, color: [ 0, 0, 0, 255 ]
};
/** How far above the baseline the text box starts, relative to the font size. */
const ASCENT = 0.95;
const MIN_FONT_SIZE = 2;
const MAX_FONT_SIZE = 400;

/** The text editor of the frame while it is on. */
let session: TextEditingSession | null = null;

/**
 * Adds the _Edit text_ button once the parent sent the labels. In the mode it starts, the text of
 * the document itself is edited in place: PDFium holds the document and writes it, and pdf.js shows
 * the pages. The parent loads the saved document into the frame when the mode ends.
 */
export function setupTextEditing() {
    window.addEventListener("message", ({ origin, data }) => {
        if (origin !== window.location.origin) return;
        if (data?.type === "trilium-text-editor-labels" && !document.getElementById("tnEditTextButton")) {
            addButton(data.labels);
            addBlankPageButton(data.labels.addBlankPage);
        } else if (data?.type === "trilium-text-editor-save-failed") {
            session?.resume();
        }
    });
}

/** Applies the text that is being typed when the reader has left the frame, for a save to have it. */
export async function commitPendingText() {
    if (session && !document.hasFocus()) {
        await session.commit();
    }
}

function addButton(labels: PdfTextEditorLabels) {
    const button = createButton("tnEditTextButton", labels.editText);
    button.classList.add("toolbarButton");
    button.addEventListener("click", () => {
        if (session) {
            void session.finish();
            return;
        }
        const app = window.PDFViewerApplication;
        if (!app?.pdfDocument) return;
        session = new TextEditingSession(labels, button);
        void session.start();
    });
    document.getElementById("editorModeButtons")?.before(button);

    // The panel edits the pages of pdf.js, and the text editor those of PDFium.
    const whenReady = () => {
        const app = window.PDFViewerApplication;
        if (!app) {
            setTimeout(whenReady, 50);
            return;
        }
        app.eventBus.on("sidebarviewchanged", ({ view }: { view: number }) => {
            button.disabled = view !== 0;
        });
    };
    whenReady();
}

class TextEditingSession {
    private document: TextDocument | null = null;
    private engine: TextEngine | null = null;
    private hasEdits = false;
    private isBusy = false;
    private editor: BlockEditor | null = null;
    /** The pages whose text differs from what pdf.js shows. */
    private readonly editedPages = new Set<number>();
    private readonly overlays = new Map<number, HTMLElement>();
    private readonly bar: FormatBar;
    private readonly listeners = new AbortController();

    constructor(private readonly labels: PdfTextEditorLabels, private readonly button: HTMLButtonElement) {
        this.bar = new FormatBar(labels, {
            onStyle: (patch) => this.editor?.applyStyle(patch),
            onUndo: () => void this.revert("undo"),
            onRedo: () => void this.revert("redo"),
            onDone: () => void this.finish()
        });
    }

    async start() {
        const { app, labels } = this;
        this.button.classList.add("toggled");
        this.button.disabled = true;
        // Commits a drawing or a text box, and lets go of the annotation tool.
        app.eventBus.dispatch("switchannotationeditormode", { source: this, mode: 0 });
        document.body.classList.add("tn-text-editing");
        document.getElementById("toolbarContainer")?.after(this.bar.element);
        this.bar.setStatus(labels.loading);
        try {
            const bytes = await serializeDocument(app);
            this.engine = await loadEngine();
            this.document = await this.engine.openTextDocument(bytes, await loadAssets());
        } catch (error) {
            console.error("Could not start to edit the text:", error);
            this.bar.setStatus(labels.cannotEdit);
            this.button.disabled = false;
            return;
        }

        setEditedDocument({
            isModified: () => this.hasEdits,
            save: () => this.requireDocument().save()
        });
        announcePageEditor(true);
        const { signal } = this.listeners;
        app.eventBus.on("pagerendered", ({ pageNumber }: { pageNumber: number }) => {
            this.showPage(pageNumber - 1);
        }, { signal });
        window.addEventListener("keydown", (event) => this.onKeyDown(event), { capture: true, signal });
        this.button.disabled = false;
        this.resume();
        for (let i = 0; i < app.pdfDocument.numPages; i++) {
            if (app.pdfViewer.getPageView(i)?.div.querySelector("canvas")) {
                this.showPage(i);
            }
        }
    }

    /** Lets the reader edit, at first and after a save that failed. */
    resume() {
        this.isBusy = false;
        document.body.classList.remove("tn-text-saving");
        this.bar.setStatus(this.labels.hint);
        this.updateBar();
    }

    /** Applies the text that is being typed. Returns whether no editor is left open. */
    async commit() {
        const { editor } = this;
        if (!editor) return true;
        if (editor.isCommitting) return false;
        editor.isCommitting = true;
        try {
            const { pageIndex, block, position } = editor.target;
            const chars = editor.readChars();
            const { isChanged, isOverflowing } = block
                ? await this.requireDocument().replaceBlock(pageIndex, block, chars)
                : await this.requireDocument().addText(
                    pageIndex, position[0], position[1], editor.angle, chars);
            this.closeEditor();
            if (isChanged) {
                this.onEdited(pageIndex);
                if (isOverflowing) this.bar.setStatus(this.labels.overflow);
            } else {
                this.showPage(pageIndex);
            }
            return true;
        } catch (error) {
            editor.isCommitting = false;
            const isUnsupported = this.engine && error instanceof this.engine.UnsupportedTextError;
            if (!isUnsupported) console.error("Could not write the text:", error);
            this.bar.setStatus(isUnsupported
                ? this.labels.unsupportedCharacters.replace("%s", (error as { characters: string }).characters)
                : this.labels.failed);
            return false;
        }
    }

    /** Ends the mode. The parent saves the document and loads it into the frame. */
    async finish() {
        if (this.isBusy) return;
        if (this.document && !(await this.commit())) return;
        if (this.hasEdits) {
            this.isBusy = true;
            document.body.classList.add("tn-text-saving");
            this.bar.setStatus(this.labels.saving);
            announcePageEditor(false);
            return;
        }

        this.listeners.abort();
        for (const overlay of this.overlays.values()) {
            overlay.remove();
        }
        this.bar.element.remove();
        document.body.classList.remove("tn-text-editing");
        this.button.classList.remove("toggled");
        if (this.document) {
            setEditedDocument(null);
            this.document.close();
            announcePageEditor(false);
        }
        session = null;
    }

    private get app() {
        const app = window.PDFViewerApplication;
        if (!app) throw new Error("The viewer is not ready.");
        return app;
    }

    private requireDocument() {
        if (!this.document) throw new Error("The document is not open for editing.");
        return this.document;
    }

    private onEdited(pageIndex: number) {
        this.hasEdits = true;
        this.editedPages.add(pageIndex);
        this.bar.setStatus(this.labels.hint);
        this.showPage(pageIndex);
        this.updateBar();
        announceModified();
    }

    private async revert(direction: "undo" | "redo") {
        if (this.isBusy || this.editor || !this.document) return;
        const pageIndex = this.document[direction]();
        if (pageIndex !== null) {
            this.onEdited(pageIndex);
        }
    }

    private updateBar() {
        this.bar.update(this.editor?.currentStyle ?? null, {
            canUndo: !this.editor && !!this.document?.canUndo,
            canRedo: !this.editor && !!this.document?.canRedo
        });
    }

    private onKeyDown(event: KeyboardEvent) {
        if (this.editor || this.bar.element.contains(event.target as Node)) return;
        if ((event.ctrlKey || event.metaKey) && [ "z", "y" ].includes(event.key.toLowerCase())) {
            event.preventDefault();
            event.stopImmediatePropagation();
            void this.revert(event.shiftKey || event.key.toLowerCase() === "y" ? "redo" : "undo");
        }
    }

    /** Draws the text boxes of a page, over a new picture of the page if its text was edited. */
    private showPage(pageIndex: number) {
        const view = this.app.pdfViewer.getPageView(pageIndex);
        if (!view || !this.document) return;
        // pdf.js draws the page again at another zoom, which would drop the text being typed.
        if (this.editor?.target.pageIndex === pageIndex) {
            void this.commit();
            return;
        }

        this.overlays.get(pageIndex)?.remove();
        const overlay = document.createElement("div");
        overlay.className = "tn-text-overlay";
        this.overlays.set(pageIndex, overlay);
        if (this.editedPages.has(pageIndex)) {
            overlay.append(this.drawPage(pageIndex));
        }
        for (const block of this.document.getBlocks(pageIndex)) {
            overlay.append(this.createBox(pageIndex, block));
        }
        overlay.addEventListener("mousedown", (event) => {
            if (event.target === overlay || event.target instanceof HTMLCanvasElement) {
                event.preventDefault();
                void this.onPageClick(pageIndex, event);
            }
        });
        view.div.append(overlay);
    }

    private drawPage(pageIndex: number) {
        const view = this.app.pdfViewer.getPageView(pageIndex);
        const canvas = document.createElement("canvas");
        if (!view) return canvas;
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.round(view.viewport.width * ratio);
        canvas.height = Math.round(view.viewport.height * ratio);
        canvas.getContext("2d")?.putImageData(
            this.requireDocument().renderPage(pageIndex, canvas.width, canvas.height, view.rotation), 0, 0);
        return canvas;
    }

    private createBox(pageIndex: number, block: TextBlock) {
        const box = document.createElement("div");
        box.className = "tn-text-box";
        box.tabIndex = 0;
        box.role = "button";
        box.ariaLabel = readBlock(block).chars.map(({ char }) => char).join("");
        const size = getLineSize(block.lines[0]);
        const top = block.lines[0].baseline + size * ASCENT;
        const bottom = block.lines[block.lines.length - 1].baseline - size * 0.3;
        const left = Math.min(...block.lines.map((line) => line.left));
        this.place(box, pageIndex, block.angle, left, top, block.right - left, top - bottom);
        const open = () => void this.openEditor({ pageIndex, block, position: [ 0, 0 ] });
        box.addEventListener("mousedown", (event) => {
            event.preventDefault();
            open();
        });
        box.addEventListener("keydown", (event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            event.stopPropagation();
            open();
        });
        return box;
    }

    /** Puts an element over a rectangle in the frame of the text. Returns pixels per PDF unit. */
    private place(
        element: HTMLElement, pageIndex: number, angle: number,
        left: number, top: number, width: number, height: number
    ) {
        const view = this.app.pdfViewer.getPageView(pageIndex);
        if (!view) return 1;
        const toView = (along: number, up: number) =>
            view.viewport.convertToViewportPoint(...toPage(angle, along, up));
        const [ x, y ] = toView(left, top);
        const [ unitX, unitY ] = toView(left + 1, top);
        const scale = Math.hypot(unitX - x, unitY - y);
        Object.assign(element.style, {
            left: `${x}px`, top: `${y}px`, width: `${width * scale}px`, height: `${height * scale}px`,
            transform: `rotate(${Math.atan2(unitY - y, unitX - x)}rad)`
        });
        return scale;
    }

    /** A click beside the text ends the current edit, or starts a new text there. */
    private async onPageClick(pageIndex: number, event: MouseEvent) {
        if (this.isBusy) return;
        if (this.editor) {
            await this.commit();
            return;
        }
        const view = this.app.pdfViewer.getPageView(pageIndex);
        const overlay = this.overlays.get(pageIndex);
        if (!view || !overlay) return;
        const bounds = overlay.getBoundingClientRect();
        const x = event.clientX - bounds.left;
        const y = event.clientY - bounds.top;
        // The new text is upright on the screen, whichever way the page is turned.
        const [ startX, startY ] = view.viewport.convertToPdfPoint(x, y);
        const [ endX, endY ] = view.viewport.convertToPdfPoint(x + 100, y);
        const angle = Math.atan2(endY - startY, endX - startX);
        await this.openEditor({ pageIndex, block: null, position: [ startX, startY ], angle });
    }

    private async openEditor(target: EditorTarget) {
        if (this.isBusy) return;
        const source = target.block && readBlock(target.block).chars.map(({ char }) => char).join("");
        if (this.editor) {
            const previousPage = this.editor.target.pageIndex;
            if (!(await this.commit())) return;
            // The objects of the block are those of before the edit, unless another page changed.
            if (previousPage === target.pageIndex && target.block) {
                const { left, lines: [ { baseline } ] } = target.block;
                target.block = this.requireDocument().getBlocks(target.pageIndex).find((block) =>
                    block.lines[0].baseline === baseline && block.left === left
                    && readBlock(block).chars.map(({ char }) => char).join("") === source) ?? null;
                if (!target.block) return;
            }
        }

        const overlay = this.overlays.get(target.pageIndex);
        if (!overlay) return;
        const editor = new BlockEditor(target, {
            onInput: () => {
                this.bar.setStatus(this.labels.hint);
                announceModified();
            },
            onSelect: () => this.updateBar(),
            onLeave: (next) => {
                if (!(next && this.bar.element.contains(next))) void this.commit();
            },
            onCancel: () => {
                this.closeEditor();
                this.showPage(target.pageIndex);
                this.bar.setStatus(this.labels.hint);
            },
            onCommit: () => void this.commit()
        });
        const { left, top, width, height } = editor.bounds;
        const scale = this.place(editor.element, target.pageIndex, editor.angle, left, top, width, height);
        editor.show(scale);
        this.editor = editor;
        overlay.classList.add("editing");
        overlay.append(editor.element);
        editor.focus();
        this.updateBar();
    }

    private closeEditor() {
        const { editor } = this;
        this.editor = null;
        editor?.close();
        this.updateBar();
    }
}

interface EditorTarget {
    pageIndex: number;
    /** The paragraph to edit, or `null` for a new text at `position`. */
    block: TextBlock | null;
    position: [ number, number ];
    /** The direction of a new text. */
    angle?: number;
}

interface EditorCallbacks {
    onInput(): void;
    onSelect(): void;
    onLeave(next: Node | null): void;
    onCancel(): void;
    onCommit(): void;
}

/** The box that a paragraph is typed in. Each `span` holds the characters of one style. */
class BlockEditor {
    readonly element = document.createElement("div");
    isCommitting = false;
    private readonly styles: TextStyle[] = [];
    private readonly initialChars: StyledChar[];
    /** The selection, as character offsets, which stays when the focus moves to the format bar. */
    private selection: [ number, number ] = [ 0, 0 ];
    private scale = 1;
    private isClosed = false;

    constructor(readonly target: EditorTarget, private readonly callbacks: EditorCallbacks) {
        this.initialChars = target.block ? readBlock(target.block).chars : [];
        this.styles.push(this.initialChars[0]?.style ?? DEFAULT_STYLE);

        const { element } = this;
        element.className = "tn-text-editor";
        element.contentEditable = "true";
        element.spellcheck = false;
        element.role = "textbox";
        element.ariaMultiLine = "true";
        element.addEventListener("mousedown", (event) => event.stopPropagation());
        element.addEventListener("input", () => {
            this.rememberSelection();
            callbacks.onInput();
        });
        element.addEventListener("keyup", () => this.onSelectionChange());
        element.addEventListener("mouseup", () => this.onSelectionChange());
        element.addEventListener("keydown", (event) => this.onKeyDown(event));
        element.addEventListener("paste", (event) => {
            event.preventDefault();
            const text = event.clipboardData?.getData("text/plain") ?? "";
            document.execCommand("insertText", false, text.replace(/\r\n?/g, "\n"));
        });
        element.addEventListener("blur", (event) => {
            if (!this.isClosed) callbacks.onLeave(event.relatedTarget as Node | null);
        });
    }

    get angle() {
        return this.target.block?.angle ?? this.target.angle ?? 0;
    }

    /** The rectangle of the text, in its own frame. */
    get bounds() {
        const { block, position } = this.target;
        if (!block) {
            const [ along, up ] = fromPage(this.angle, ...position);
            return { left: along, top: up + DEFAULT_STYLE.size * ASCENT, width: 200, height: DEFAULT_STYLE.size * 1.2 };
        }
        const top = block.lines[0].baseline + getLineSize(block.lines[0]) * ASCENT;
        const left = Math.min(...block.lines.map((line) => line.left));
        const bottom = block.lines[block.lines.length - 1].baseline;
        return { left, top, width: block.right - left, height: top - bottom + getLineSize(block.lines[0]) * 0.3 };
    }

    /** The style at the caret, or at the start of the selection. */
    get currentStyle() {
        const chars = this.readChars();
        const [ start, end ] = this.selection;
        const index = start === end ? start - 1 : start;
        return chars[Math.min(Math.max(index, 0), chars.length - 1)]?.style ?? this.styles[0];
    }

    show(scale: number) {
        const { element, target: { block } } = this;
        this.scale = scale;
        element.style.minWidth = element.style.width;
        element.style.minHeight = element.style.height;
        element.style.height = "auto";
        if (!block || block.lines.length === 1) {
            element.style.width = "max-content";
        } else {
            // The letters of the box are not exactly as wide as those of the document.
            element.style.width = `${parseFloat(element.style.width) + scale * 4}px`;
        }
        const size = block ? getLineSize(block.lines[0]) : DEFAULT_STYLE.size;
        element.style.lineHeight = String((block?.leading ?? size * 1.2) / size);
        element.style.textAlign = block?.isCentered ? "center" : "";
        this.render(this.initialChars);
    }

    focus() {
        this.element.focus();
        const end = this.initialChars.length;
        this.select(end, end);
    }

    close() {
        this.isClosed = true;
        this.element.remove();
    }

    readChars(): StyledChar[] {
        const chars: StyledChar[] = [];
        const visit = (node: Node, style: TextStyle) => {
            if (node instanceof Text) {
                for (const char of node.data) {
                    chars.push({ char: char === "\u00a0" ? " " : char, style });
                }
            } else if (node instanceof HTMLBRElement) {
                chars.push({ char: "\n", style });
            } else if (node instanceof HTMLElement) {
                const own = node.dataset.style ? this.styles[Number(node.dataset.style)] : style;
                for (const child of node.childNodes) {
                    visit(child, own);
                }
            }
        };
        visit(this.element, this.styles[0]);
        // The browser ends the text with a line break of its own after an empty last line.
        if (chars.at(-1)?.char === "\n") {
            chars.pop();
        }
        // A character keeps the style object of the document, which tells what was not changed.
        return chars.map(({ char, style }) => ({
            char, style: this.styles.find((known) => isSameStyle(known, style)) ?? style
        }));
    }

    /** Changes the selected text, or the whole paragraph when nothing is selected. */
    applyStyle(patch: StylePatch) {
        const chars = this.readChars();
        const [ start, end ] = this.selection;
        const isWhole = start === end;
        const restyled = new Map<TextStyle, TextStyle>();
        const patched = chars.map(({ char, style }, index) => {
            if (!isWhole && (index < start || index >= end)) return { char, style };
            let own = restyled.get(style);
            if (!own) {
                own = patchStyle(style, patch);
                restyled.set(style, own);
            }
            return { char, style: own };
        });
        if (chars.length === 0) {
            this.styles[0] = patchStyle(this.styles[0], patch);
        }
        this.render(patched);
        this.element.focus();
        this.select(start, end);
        this.callbacks.onInput();
        this.callbacks.onSelect();
    }

    private render(chars: StyledChar[]) {
        const { element, scale } = this;
        const base = chars[0]?.style ?? this.styles[0];
        this.styles.splice(0, this.styles.length, base);
        element.replaceChildren();
        setTextStyle(element, base, scale);
        const [ red, green, blue ] = base.color;
        element.classList.toggle("light-text", red * 0.299 + green * 0.587 + blue * 0.114 > 160);

        let span: HTMLSpanElement | null = null;
        let current: TextStyle | null = null;
        for (const { char, style } of chars) {
            if (!span || style !== current) {
                span = document.createElement("span");
                let index = this.styles.indexOf(style);
                if (index < 0) {
                    index = this.styles.push(style) - 1;
                }
                span.dataset.style = String(index);
                setTextStyle(span, style, scale);
                element.append(span);
                current = style;
            }
            if (char === "\n") {
                span.append(document.createElement("br"));
            } else if (span.lastChild instanceof Text) {
                span.lastChild.appendData(char);
            } else {
                span.append(char);
            }
        }
        if (chars.at(-1)?.char === "\n") {
            span?.append(document.createElement("br"));
        }
    }

    private onKeyDown(event: KeyboardEvent) {
        event.stopPropagation();
        const isCommand = event.ctrlKey || event.metaKey;
        if (event.key === "Escape") {
            event.preventDefault();
            this.callbacks.onCancel();
        } else if (event.key === "Enter") {
            event.preventDefault();
            if (isCommand) {
                this.callbacks.onCommit();
            } else {
                document.execCommand("insertLineBreak");
            }
        } else if (isCommand && [ "b", "i" ].includes(event.key.toLowerCase())) {
            event.preventDefault();
            this.rememberSelection();
            const { bold, italic } = this.currentStyle;
            this.applyStyle(event.key.toLowerCase() === "b" ? { bold: !bold } : { italic: !italic });
        } else if (isCommand && event.key.toLowerCase() === "u") {
            event.preventDefault();
        }
    }

    private onSelectionChange() {
        this.rememberSelection();
        this.callbacks.onSelect();
    }

    private rememberSelection() {
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0) return;
        const range = selection.getRangeAt(0);
        if (!this.element.contains(range.startContainer)) return;
        this.selection = [
            this.getOffset(range.startContainer, range.startOffset),
            this.getOffset(range.endContainer, range.endOffset)
        ];
    }

    /** The number of characters before a point in the box. */
    private getOffset(container: Node, offset: number) {
        const range = document.createRange();
        range.selectNodeContents(this.element);
        range.setEnd(container, offset);
        const content = range.cloneContents();
        return [ ...content.textContent ?? "" ].length + content.querySelectorAll("br").length;
    }

    private select(start: number, end: number) {
        this.selection = [ start, end ];
        const range = document.createRange();
        range.selectNodeContents(this.element);
        const from = this.findPoint(start);
        const to = this.findPoint(end);
        if (from) range.setStart(...from);
        if (to) range.setEnd(...to);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
    }

    /** The point in the box after `offset` characters. */
    private findPoint(offset: number): [ Node, number ] | null {
        let left = offset;
        const walker = document.createTreeWalker(this.element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        let last: [ Node, number ] | null = null;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (node instanceof Text) {
                const chars = [ ...node.data ];
                if (left <= chars.length) return [ node, chars.slice(0, left).join("").length ];
                left -= chars.length;
                last = [ node, node.data.length ];
            } else if (node instanceof HTMLBRElement && node.parentNode) {
                const index = [ ...node.parentNode.childNodes ].indexOf(node);
                if (left === 0) return [ node.parentNode, index ];
                left--;
                last = [ node.parentNode, index + 1 ];
            }
        }
        return last;
    }
}

/** The bar below the toolbar: how the text looks, undo, and the end of the mode. */
class FormatBar {
    readonly element = document.createElement("div");
    private readonly status = document.createElement("span");
    private readonly size = document.createElement("input");
    private readonly color = document.createElement("input");
    private readonly bold: HTMLButtonElement;
    private readonly italic: HTMLButtonElement;
    private readonly undo: HTMLButtonElement;
    private readonly redo: HTMLButtonElement;
    private readonly done: HTMLButtonElement;

    constructor(labels: PdfTextEditorLabels, callbacks: {
        onStyle(patch: StylePatch): void; onUndo(): void; onRedo(): void; onDone(): void;
    }) {
        const { element, size, color, status } = this;
        element.id = "tnTextBar";
        element.role = "toolbar";
        element.ariaLabel = labels.editText;
        status.role = "status";
        status.className = "tn-text-status";

        size.type = "number";
        size.min = String(MIN_FONT_SIZE);
        size.max = String(MAX_FONT_SIZE);
        size.title = size.ariaLabel = labels.fontSize;
        size.addEventListener("change", () => {
            const value = Number(size.value);
            if (value >= MIN_FONT_SIZE && value <= MAX_FONT_SIZE) callbacks.onStyle({ size: value });
        });
        color.type = "color";
        color.title = color.ariaLabel = labels.color;
        color.addEventListener("change", () => {
            const channels = [ 1, 3, 5 ].map((start) => parseInt(color.value.slice(start, start + 2), 16));
            callbacks.onStyle({ color: [ channels[0], channels[1], channels[2], 255 ] });
        });

        const toggle = (id: string, label: string, onClick: () => void) => {
            const button = createButton(id, label);
            button.classList.add("tn-text-button");
            // Keeps the focus, and with it the selection, in the text.
            button.addEventListener("mousedown", (event) => event.preventDefault());
            button.addEventListener("click", onClick);
            return button;
        };
        this.bold = toggle("tnTextBold", labels.bold, () => callbacks.onStyle({ bold: !isPressed(this.bold) }));
        this.italic = toggle("tnTextItalic", labels.italic, () => callbacks.onStyle({ italic: !isPressed(this.italic) }));
        this.undo = toggle("tnTextUndo", labels.undo, callbacks.onUndo);
        this.redo = toggle("tnTextRedo", labels.redo, callbacks.onRedo);
        this.done = toggle("tnTextDone", labels.done, callbacks.onDone);
        this.done.textContent = labels.done;
        element.append(size, this.bold, this.italic, color, this.undo, this.redo, status, this.done);
        element.addEventListener("keydown", (event) => event.stopPropagation());
        this.update(null, { canUndo: false, canRedo: false });
    }

    setStatus(text: string) {
        this.status.textContent = text;
    }

    /** Shows `style`, or turns the controls of the style off when no text is being edited. */
    update(style: TextStyle | null, { canUndo, canRedo }: { canUndo: boolean; canRedo: boolean }) {
        for (const control of [ this.size, this.color, this.bold, this.italic ]) {
            control.disabled = !style;
        }
        this.undo.disabled = !canUndo;
        this.redo.disabled = !canRedo;
        this.bold.ariaPressed = String(!!style?.bold);
        this.italic.ariaPressed = String(!!style?.italic);
        if (!style) return;
        this.size.value = String(Math.round(style.size * 10) / 10);
        this.color.value = `#${style.color.slice(0, 3).map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    }
}

function isPressed(button: HTMLButtonElement) {
    return button.ariaPressed === "true";
}

/** A font of the document has one weight and one slant, so another one replaces it. */
function patchStyle(style: TextStyle, patch: StylePatch): TextStyle {
    const patched = { ...style, ...patch };
    const keepsFont = patched.bold === style.bold && patched.italic === style.italic;
    return { ...patched, font: keepsFont ? style.font : 0 };
}

function setTextStyle(element: HTMLElement, style: TextStyle, scale: number) {
    Object.assign(element.style, {
        fontFamily: FONT_STACKS[style.family],
        fontSize: `${style.size * scale}px`,
        fontWeight: style.bold ? "bold" : "normal",
        fontStyle: style.italic ? "italic" : "normal",
        color: `rgb(${style.color.slice(0, 3).join(" ")})`
    });
}

function createButton(id: string, label: string) {
    const button = document.createElement("button");
    button.id = id;
    button.type = "button";
    button.title = label;
    button.ariaLabel = label;
    return button;
}

/** Imports the bundle of the engine, which `scripts/build.ts` puts beside this one. */
async function loadEngine(): Promise<TextEngine> {
    // A template literal inside `new URL()` would make Vite read it as a pattern of files.
    const fileName = `text_engine.mjs${new URL(import.meta.url).search}`;
    const url = new URL(fileName, import.meta.url).href;
    return import(/* @vite-ignore */ url);
}

async function loadAssets(): Promise<TextEngineAssets> {
    return {
        wasm: await fetchAsset("pdfium.wasm"),
        loadUnicodeFont: (bold, italic) => fetchAsset(`standard_fonts/LiberationSans-${
            bold && italic ? "BoldItalic" : bold ? "Bold" : italic ? "Italic" : "Regular"}.ttf`)
    };
}

async function fetchAsset(path: string) {
    const response = await fetch(new URL(path, import.meta.url));
    if (!response.ok) throw new Error(`Could not load ${path}: ${response.status}`);
    return response.arrayBuffer();
}
