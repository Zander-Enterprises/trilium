/**
 * The PDFium half of the text editor: reads the text objects of a page and writes them again.
 * It is a bundle of its own (`text_engine.mjs`), loaded when the reader starts to edit text.
 */

import { init, type WrappedPdfiumModule } from "@embedpdf/pdfium";

import {
    findFirstChange, type FontFamily, fromPage, groupIntoBlocks, pushDown, readBlock, type StyledChar,
    type TextBlock, type TextRun, type TextStyle, toPage, wrapChars
} from "./layout";

export interface TextEngineAssets {
    wasm: ArrayBuffer;
    /** Loads a TrueType font that covers Latin, Greek and Cyrillic. */
    loadUnicodeFont(bold: boolean, italic: boolean): Promise<ArrayBuffer>;
}

/** Characters that no available font can print. */
export class UnsupportedTextError extends Error {
    constructor(readonly characters: string) {
        super(`No font for: ${characters}`);
    }
}

/** PDFium cannot open the document, for example because it needs a password. */
export class UnreadableDocumentError extends Error {}

const PAGE_OBJECT_TEXT = 1;
const RENDER_ANNOTATIONS = 0x01;
const RENDER_RGBA = 0x10;
const BITMAP_BGRA = 4;
const FONT_FIXED = 1 << 0;
const FONT_SERIF = 1 << 1;
const FONT_ITALIC = 1 << 6;
const FONT_FORCE_BOLD = 1 << 18;
const FONT_TRUETYPE = 2;
/** A private-use character, which no font maps to a glyph. */
const UNMAPPED_CHARACTER = 0xE123;
/** Windows-1252, the characters that a standard font can print, beyond ASCII and Latin-1. */
const WINDOWS_1252 = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
/** The free space that a new or a one-line text keeps to the edge of the page. */
const PAGE_MARGIN = 36;

const STANDARD_FONTS: Record<FontFamily, [ string, string, string, string ]> = {
    sans: [ "Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique" ],
    serif: [ "Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic" ],
    mono: [ "Courier", "Courier-Bold", "Courier-Oblique", "Courier-BoldOblique" ]
};

interface PlacedObject {
    object: number;
    index: number;
}

/** An object that an edit moved, in page coordinates. */
interface MovedObject {
    object: number;
    x: number;
    y: number;
}

/** A change of the text of one page, with the objects it swapped. */
interface TextEdit {
    pageIndex: number;
    removed: PlacedObject[];
    inserted: PlacedObject[];
    moved: MovedObject[];
}

/** What an edit did to the page. */
export interface EditResult {
    isChanged: boolean;
    /** Whether text now ends below the page. */
    isOverflowing: boolean;
}

const UNCHANGED: EditResult = { isChanged: false, isOverflowing: false };

interface FontInfo {
    family: FontFamily;
    bold: boolean;
    italic: boolean;
    missingGlyph: string;
}

let pdfiumPromise: Promise<WrappedPdfiumModule> | undefined;

export async function openTextDocument(bytes: Uint8Array, assets: TextEngineAssets) {
    pdfiumPromise ??= init({ wasmBinary: assets.wasm }).then((pdfium) => {
        pdfium.PDFiumExt_Init();
        return pdfium;
    });
    return new TextDocument(await pdfiumPromise, bytes, assets);
}

export class TextDocument {
    private readonly doc: number;
    private readonly data: number;
    /** Room for the numbers that PDFium returns through pointers. */
    private readonly scratch: number;
    private readonly pages = new Map<number, number>();
    private readonly fonts = new Map<number, FontInfo>();
    private readonly loadedFonts = new Map<string, number>();
    private readonly buffers: number[] = [];
    private readonly widths = new Map<string, number | null>();
    private readonly done: TextEdit[] = [];
    private readonly undone: TextEdit[] = [];

    constructor(
        private readonly pdfium: WrappedPdfiumModule, bytes: Uint8Array,
        private readonly assets: TextEngineAssets
    ) {
        this.scratch = this.allocate(256);
        this.data = this.copyIn(bytes);
        this.doc = pdfium.FPDF_LoadMemDocument(this.data, bytes.length, "");
        if (!this.doc) {
            this.freeBuffers();
            throw new UnreadableDocumentError("PDFium cannot open the document.");
        }
    }

    get canUndo() {
        return this.done.length > 0;
    }

    get canRedo() {
        return this.undone.length > 0;
    }

    /** The paragraphs of a page. They stay valid until the text of the page changes. */
    getBlocks(pageIndex: number): TextBlock[] {
        const { pdfium } = this;
        const page = this.getPage(pageIndex);
        const textPage = pdfium.FPDFText_LoadPage(page);
        try {
            const runs: TextRun[] = [];
            for (let i = 0; i < pdfium.FPDFPage_CountObjects(page); i++) {
                const object = pdfium.FPDFPage_GetObject(page, i);
                const run = pdfium.FPDFPageObj_GetType(object) === PAGE_OBJECT_TEXT
                    && this.readRun(object, textPage);
                if (run) {
                    runs.push(run);
                }
            }
            return groupIntoBlocks(runs);
        } finally {
            pdfium.FPDFText_ClosePage(textPage);
        }
    }

    /**
     * Replaces the text of `block` with `chars`. The lines above the first change keep their
     * objects, and the text from there on is wrapped at the right edge of the paragraph. A
     * paragraph that gets longer moves the text below it down.
     */
    async replaceBlock(pageIndex: number, block: TextBlock, chars: StyledChar[]): Promise<EditResult> {
        const { chars: before, lineStarts } = readBlock(block);
        const firstChange = findFirstChange(before, chars);
        if (firstChange === null) return UNCHANGED;

        let firstLine = 0;
        while (firstLine + 1 < lineStarts.length && lineStarts[firstLine + 1] <= firstChange) {
            firstLine++;
        }
        const changed = chars.slice(lineStarts[firstLine]);
        const lines = block.lines.slice(firstLine);
        const { objects, baseline } = await this.layOut({
            chars: changed,
            angle: block.angle,
            firstLeft: lines[0].left,
            left: block.lines.length > 1 ? block.left : lines[0].left,
            right: block.lines.length > 1 ? block.right : this.getRightLimit(pageIndex, block),
            baseline: lines[0].baseline,
            leading: block.leading,
            isCentered: block.isCentered
        });
        const { moves, bottom } = findMoves(block, baseline, this.getBlocks(pageIndex));
        this.swapObjects(
            pageIndex, lines.flatMap((line) => line.runs.map((run) => run.object)), objects, moves);
        return { isChanged: true, isOverflowing: bottom < this.getLimits(pageIndex, block.angle).bottom };
    }

    /** Adds a text whose first baseline starts at the point `x`, `y` of the page. */
    async addText(pageIndex: number, x: number, y: number, angle: number, chars: StyledChar[]): Promise<EditResult> {
        if (!chars.some(({ char }) => char.trim())) return UNCHANGED;
        const [ along, up ] = fromPage(angle, x, y);
        const size = Math.max(...chars.map(({ style }) => style.size));
        const { objects, baseline } = await this.layOut({
            chars, angle, firstLeft: along, left: along,
            right: this.getRightLimit(pageIndex, { angle, left: along, right: along }),
            baseline: up, leading: size * 1.2, isCentered: false
        });
        this.swapObjects(pageIndex, [], objects, []);
        return { isChanged: true, isOverflowing: baseline < this.getLimits(pageIndex, angle).bottom };
    }

    /** Takes back the last edit. Returns the page it was on. */
    undo() {
        return this.revert(this.done, this.undone);
    }

    redo() {
        return this.revert(this.undone, this.done);
    }

    /** Draws a page, with its annotations, in a bitmap of `width` by `height` pixels. */
    renderPage(pageIndex: number, width: number, height: number, rotation: number): ImageData {
        const { pdfium } = this;
        const page = this.getPage(pageIndex);
        const stride = width * 4;
        const buffer = pdfium.pdfium.wasmExports.malloc(stride * height);
        if (!buffer) throw new Error("Not enough memory to draw the page.");
        const bitmap = pdfium.FPDFBitmap_CreateEx(width, height, BITMAP_BGRA, buffer, stride);
        try {
            pdfium.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xFFFFFFFF);
            pdfium.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height,
                (rotation / 90) % 4, RENDER_ANNOTATIONS | RENDER_RGBA);
            const pixels = this.heap.slice(buffer, buffer + stride * height);
            return new ImageData(new Uint8ClampedArray(pixels.buffer), width, height);
        } finally {
            pdfium.FPDFBitmap_Destroy(bitmap);
            pdfium.pdfium.wasmExports.free(buffer);
        }
    }

    /** The bytes of the document with its edits. */
    save(): Uint8Array {
        const { pdfium } = this;
        const writer = pdfium.PDFiumExt_OpenFileWriter();
        let buffer = 0;
        try {
            pdfium.PDFiumExt_SaveAsCopy(this.doc, writer);
            const size = pdfium.PDFiumExt_GetFileWriterSize(writer);
            if (!size) throw new Error("PDFium could not write the document.");
            buffer = pdfium.pdfium.wasmExports.malloc(size);
            pdfium.PDFiumExt_GetFileWriterData(writer, buffer, size);
            return this.heap.slice(buffer, buffer + size);
        } finally {
            pdfium.PDFiumExt_CloseFileWriter(writer);
            if (buffer) pdfium.pdfium.wasmExports.free(buffer);
        }
    }

    close() {
        const { pdfium } = this;
        // What an edit or its undo removed is on no page, so nothing else frees it.
        for (const { removed } of [ ...this.done, ...this.undone ]) {
            this.destroyObjects(removed);
        }
        for (const font of this.loadedFonts.values()) {
            pdfium.FPDFFont_Close(font);
        }
        for (const page of this.pages.values()) {
            pdfium.FPDF_ClosePage(page);
        }
        pdfium.FPDF_CloseDocument(this.doc);
        this.freeBuffers();
    }

    private getPage(pageIndex: number) {
        let page = this.pages.get(pageIndex);
        if (!page) {
            page = this.pdfium.FPDF_LoadPage(this.doc, pageIndex);
            if (!page) throw new Error(`PDFium cannot read page ${pageIndex + 1}.`);
            this.pages.set(pageIndex, page);
        }
        return page;
    }

    private readRun(object: number, textPage: number): TextRun | null {
        const { pdfium } = this;
        const text = this.readText(object, textPage);
        if (!text) return null;
        // Invisible text is the text layer of a scan: changing it does not change the picture.
        const renderMode = pdfium.FPDFTextObj_GetTextRenderMode(object);
        if (renderMode === 3 || renderMode === 7) return null;

        pdfium.FPDFTextObj_GetFontSize(object, this.scratch);
        const [ fontSize ] = this.readFloats(1);
        pdfium.FPDFPageObj_GetMatrix(object, this.scratch);
        const [ a, b, c, d, e, f ] = this.readFloats(6);
        const size = fontSize * Math.hypot(c, d);
        // Mirrored text cannot be written again as it is.
        if (!size || a * d - b * c <= 0) return null;

        const font = pdfium.FPDFTextObj_GetFont(object);
        if (!font) return null;
        const { family, bold, italic } = this.getFontInfo(font);
        const style: TextStyle = {
            font, family, bold, italic, size,
            stretch: Math.hypot(a, b) / Math.hypot(c, d),
            color: this.readColor(object)
        };
        const angle = Math.atan2(b, a);
        const [ along, up ] = fromPage(angle, e, f);
        return { object, text, style, angle, along, up, width: this.getRunWidth(object, angle, along, text, style) };
    }

    private readText(object: number, textPage: number) {
        const { pdfium } = this;
        const length = pdfium.FPDFTextObj_GetText(object, textPage, 0, 0);
        if (length <= 2) return "";
        const buffer = pdfium.pdfium.wasmExports.malloc(length);
        pdfium.FPDFTextObj_GetText(object, textPage, buffer, length);
        const text = pdfium.pdfium.UTF16ToString(buffer);
        pdfium.pdfium.wasmExports.free(buffer);
        // PDFium reports a hyphen at the end of a line as one of these two characters.
        // eslint-disable-next-line no-control-regex
        return text.replace(/[\u0002\ufffe]/g, "-").replace(/[\u0000-\u001f\uffff]/g, "").replaceAll("\u00a0", " ");
    }

    /** The width from the bounds on the page, as only PDFium knows the spacing of the object. */
    private getRunWidth(object: number, angle: number, along: number, text: string, style: TextStyle) {
        const { pdfium, scratch } = this;
        const measured = [ ...text ].reduce(
            (sum, char) => sum + (this.getGlyphWidth(style.font, char) ?? 0) * style.size * style.stretch, 0);
        if (!text.trim() || !pdfium.FPDFPageObj_GetRotatedBounds(object, scratch)) return measured;
        const corners = this.readFloats(8);
        const ends = [ 0, 2, 4, 6 ].map((i) => fromPage(angle, corners[i], corners[i + 1])[0]);
        const trailingSpaces = text.length - text.trimEnd().length;
        const spaceWidth = (this.getGlyphWidth(style.font, " ") ?? 0.25) * style.size * style.stretch;
        return Math.max(...ends) - along + trailingSpaces * spaceWidth;
    }

    private readColor(object: number): TextStyle["color"] {
        const { pdfium, scratch } = this;
        if (!pdfium.FPDFPageObj_GetFillColor(object, scratch, scratch + 4, scratch + 8, scratch + 12)) {
            return [ 0, 0, 0, 255 ];
        }
        const heap = new Uint32Array(this.heap.buffer, scratch, 4);
        return [ heap[0], heap[1], heap[2], heap[3] ];
    }

    private getFontInfo(font: number): FontInfo {
        const known = this.fonts.get(font);
        if (known) return known;

        const { pdfium } = this;
        pdfium.FPDFFont_GetBaseFontName(font, this.scratch, 256);
        const name = pdfium.pdfium.UTF8ToString(this.scratch).toLowerCase();
        const flags = Math.max(pdfium.FPDFFont_GetFlags(font), 0);
        const isMono = !!(flags & FONT_FIXED) || /courier|mono|consol/.test(name);
        const isSerif = !/sans/.test(name)
            && (!!(flags & FONT_SERIF) || /times|serif|georgia|garamond|roman|cambria/.test(name));
        const info: FontInfo = {
            family: isMono ? "mono" : isSerif ? "serif" : "sans",
            bold: !!(flags & FONT_FORCE_BOLD) || /bold|black|heavy/.test(name),
            italic: !!(flags & FONT_ITALIC) || /italic|oblique/.test(name),
            missingGlyph: this.describeGlyph(font, UNMAPPED_CHARACTER)
        };
        this.fonts.set(font, info);
        return info;
    }

    /**
     * The width of a character at a size of 1, or `null` if the font has no glyph for it. A PDF
     * usually embeds only the glyphs it prints, and a missing one is drawn as nothing or a box.
     */
    private getGlyphWidth(font: number, char: string): number | null {
        const key = `${font}:${char}`;
        const known = this.widths.get(key);
        if (known !== undefined) return known;

        const codePoint = char.codePointAt(0) ?? 0;
        this.pdfium.FPDFFont_GetGlyphWidth(font, codePoint, 1, this.scratch);
        const [ width ] = this.readFloats(1);
        const isBlank = !char.trim();
        const glyph = isBlank ? "" : this.describeGlyph(font, codePoint);
        const hasGlyph = width > 0
            && (isBlank || (glyph !== "" && glyph !== this.getFontInfo(font).missingGlyph));
        const result = hasGlyph ? width : null;
        this.widths.set(key, result);
        return result;
    }

    /** The outline of a glyph as text, or an empty string for a glyph without one. */
    private describeGlyph(font: number, codePoint: number) {
        const { pdfium, scratch } = this;
        const path = pdfium.FPDFFont_GetGlyphPath(font, codePoint, 100);
        const count = path ? pdfium.FPDFGlyphPath_CountGlyphSegments(path) : 0;
        const points: string[] = [];
        for (let i = 0; i < count; i++) {
            const segment = pdfium.FPDFGlyphPath_GetGlyphPathSegment(path, i);
            pdfium.FPDFPathSegment_GetPoint(segment, scratch, scratch + 4);
            points.push(this.readFloats(2).map((value) => value.toFixed(1)).join(","));
        }
        return points.join(" ");
    }

    /** The font that prints `word` in `style`: its own one if that has every glyph. */
    private async resolveFont(word: string, style: TextStyle): Promise<number> {
        const chars = [ ...word ].filter((char) => char.trim());
        if (style.font && chars.every((char) => this.getGlyphWidth(style.font, char) !== null)) {
            return style.font;
        }
        const variant = (style.bold ? 1 : 0) + (style.italic ? 2 : 0);
        if (chars.every(isWindows1252)) {
            return this.loadFont(STANDARD_FONTS[style.family][variant], (name) =>
                this.pdfium.FPDFText_LoadStandardFont(this.doc, name));
        }

        const name = `unicode-${variant}`;
        if (!this.loadedFonts.has(name)) {
            const data = new Uint8Array(await this.assets.loadUnicodeFont(style.bold, style.italic));
            this.loadFont(name, () =>
                this.pdfium.FPDFText_LoadFont(this.doc, this.copyIn(data), data.length, FONT_TRUETYPE, true));
        }
        const font = this.loadFont(name, () => 0);
        const missing = chars.filter((char) => this.getGlyphWidth(font, char) === null);
        if (missing.length > 0) {
            throw new UnsupportedTextError([ ...new Set(missing) ].join(" "));
        }
        return font;
    }

    private loadFont(name: string, load: (name: string) => number) {
        let font = this.loadedFonts.get(name);
        if (!font) {
            font = load(name);
            if (!font) throw new Error(`PDFium cannot load the font ${name}.`);
            this.loadedFonts.set(name, font);
        }
        return font;
    }

    /**
     * Creates the text objects of a paragraph, which are not on the page yet. Returns them with the
     * baseline of the last line.
     */
    private async layOut({ chars, angle, firstLeft, left, right, baseline, leading, isCentered }: {
        chars: StyledChar[]; angle: number; firstLeft: number; left: number; right: number;
        baseline: number; leading: number; isCentered: boolean;
    }) {
        const fontOf = await this.resolveFonts(chars);
        const measure = (char: StyledChar) => (this.getGlyphWidth(fontOf.get(char) ?? 0, char.char) ?? 0.25)
            * char.style.size * char.style.stretch;
        const sizeOf = (text: StyledChar[]) => text.reduce((sum, char) => sum + measure(char), 0);
        // Widths measured from the page can fall short of the sum of the glyphs by a rounding.
        const maxWidth = right - Math.min(left, firstLeft) + 0.5;

        const objects: number[] = [];
        let lineBaseline = baseline;
        for (const [ lineIndex, line ] of wrapChars(chars, maxWidth, measure).entries()) {
            const size = Math.max(0, ...line.map(({ style }) => style.size));
            if (lineIndex > 0) {
                // A line that is larger than the paragraph was needs more room.
                lineBaseline -= Math.max(leading, size * 1.1);
            }
            let along = lineIndex === 0 ? firstLeft : left;
            if (isCentered) {
                along = (left + right) / 2 - sizeOf(line) / 2;
            }
            for (const segment of splitSegments(line, fontOf)) {
                const [ { style } ] = segment;
                if (segment.some(({ char }) => char !== " ")) {
                    objects.push(this.createObject(
                        fontOf.get(segment[0]) ?? 0, style, segment, angle, along, lineBaseline));
                }
                along += sizeOf(segment);
            }
        }
        return { objects, baseline: lineBaseline };
    }

    /** The font of each character. A word is printed in one font, whichever glyphs it lacks. */
    private async resolveFonts(chars: StyledChar[]) {
        const fontOf = new Map<StyledChar, number>();
        let word: StyledChar[] = [];
        const finishWord = async () => {
            if (word.length === 0) return;
            const font = await this.resolveFont(word.map(({ char }) => char).join(""), word[0].style);
            for (const char of word) {
                fontOf.set(char, font);
            }
            word = [];
        };
        for (const char of chars) {
            if (word.length > 0 && word[0].style !== char.style) {
                await finishWord();
            }
            word.push(char);
            if (!char.char.trim()) {
                await finishWord();
            }
        }
        await finishWord();
        return fontOf;
    }

    private createObject(
        font: number, style: TextStyle, segment: StyledChar[], angle: number, along: number, up: number
    ) {
        const { pdfium, scratch } = this;
        const object = pdfium.FPDFPageObj_CreateTextObj(this.doc, font, style.size);
        const text = segment.map(({ char }) => char).join("");
        const length = (text.length + 1) * 2;
        const buffer = pdfium.pdfium.wasmExports.malloc(length);
        pdfium.pdfium.stringToUTF16(text, buffer, length);
        const isSet = pdfium.FPDFText_SetText(object, buffer);
        pdfium.pdfium.wasmExports.free(buffer);
        if (!isSet) throw new Error("PDFium could not write the text.");

        const [ red, green, blue, alpha ] = style.color;
        pdfium.FPDFPageObj_SetFillColor(object, red, green, blue, alpha);
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const [ x, y ] = toPage(angle, along, up);
        new Float32Array(this.heap.buffer, scratch, 6)
            .set([ cos * style.stretch, sin * style.stretch, -sin, cos, x, y ]);
        pdfium.FPDFPageObj_SetMatrix(object, scratch);
        return object;
    }

    /** Puts `created` on the page in place of `objects`, at the depth of the first of them. */
    private swapObjects(pageIndex: number, objects: number[], created: number[], moved: MovedObject[]) {
        const { pdfium } = this;
        const page = this.getPage(pageIndex);
        const wanted = new Set(objects);
        const removed: PlacedObject[] = [];
        for (let index = 0; index < pdfium.FPDFPage_CountObjects(page); index++) {
            const object = pdfium.FPDFPage_GetObject(page, index);
            if (wanted.has(object)) {
                removed.push({ object, index });
            }
        }
        const depth = removed.length > 0 ? removed[0].index : pdfium.FPDFPage_CountObjects(page);
        const inserted = created.map((object, offset) => ({ object, index: depth + offset }));
        this.applySwap(page, removed, inserted, moved);
        for (const edit of this.undone.splice(0)) {
            this.destroyObjects(edit.removed);
        }
        this.done.push({ pageIndex, removed, inserted, moved });
    }

    private revert(from: TextEdit[], to: TextEdit[]) {
        const edit = from.pop();
        if (!edit) return null;
        const reverted: TextEdit = {
            pageIndex: edit.pageIndex, removed: edit.inserted, inserted: edit.removed,
            moved: edit.moved.map(({ object, x, y }) => ({ object, x: -x, y: -y }))
        };
        this.applySwap(
            this.getPage(edit.pageIndex), reverted.removed, reverted.inserted, reverted.moved);
        to.push(reverted);
        return edit.pageIndex;
    }

    /** Both lists are in ascending order, with the indexes that the objects have on the page. */
    private applySwap(
        page: number, removed: PlacedObject[], inserted: PlacedObject[], moved: MovedObject[]
    ) {
        const { pdfium } = this;
        for (const { object } of removed) {
            pdfium.FPDFPage_RemoveObject(page, object);
        }
        for (const { object, index } of inserted) {
            pdfium.FPDFPage_InsertObjectAtIndex(page, object, index);
        }
        for (const { object, x, y } of moved) {
            pdfium.FPDFPageObj_Transform(object, 1, 0, 0, 1, x, y);
        }
        if (!pdfium.FPDFPage_GenerateContent(page)) {
            throw new Error("PDFium could not write the page.");
        }
    }

    /** How far a text can reach before it wraps, for one that has no other line to tell. */
    private getRightLimit(pageIndex: number, { angle, left, right }: Pick<TextBlock, "angle" | "left" | "right">) {
        const limits = this.getLimits(pageIndex, angle);
        return Math.max(right, limits.right - Math.min(PAGE_MARGIN, Math.max(left - limits.left, 0)));
    }

    /** The edges of the page in the frame of text that runs at `angle`. */
    private getLimits(pageIndex: number, angle: number) {
        const { pdfium, scratch } = this;
        // The box is left, top, right, bottom in page coordinates.
        const [ x1, y1, x2, y2 ] = pdfium.FPDF_GetPageBoundingBox(this.getPage(pageIndex), scratch)
            ? this.readFloats(4) : [ 0, 792, 612, 0 ];
        const corners = [ [ x1, y1 ], [ x2, y1 ], [ x1, y2 ], [ x2, y2 ] ]
            .map(([ x, y ]) => fromPage(angle, x, y));
        const alongs = corners.map(([ along ]) => along);
        return {
            left: Math.min(...alongs), right: Math.max(...alongs),
            bottom: Math.min(...corners.map(([ , up ]) => up))
        };
    }

    private destroyObjects(objects: PlacedObject[]) {
        for (const { object } of objects) {
            this.pdfium.FPDFPageObj_Destroy(object);
        }
    }

    private get heap(): Uint8Array {
        return (this.pdfium.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
    }

    private readFloats(count: number) {
        return [ ...new Float32Array(this.heap.buffer, this.scratch, count) ];
    }

    private allocate(size: number) {
        const pointer = this.pdfium.pdfium.wasmExports.malloc(size);
        if (!pointer) throw new Error("Not enough memory to edit the document.");
        this.buffers.push(pointer);
        return pointer;
    }

    /** Copies `bytes` to memory of PDFium that stays until the document is closed. */
    private copyIn(bytes: Uint8Array) {
        const pointer = this.allocate(bytes.length);
        this.heap.set(bytes, pointer);
        return pointer;
    }

    private freeBuffers() {
        for (const pointer of this.buffers.splice(0)) {
            this.pdfium.pdfium.wasmExports.free(pointer);
        }
    }
}

/**
 * How far each text below `block` moves for the new last line of the block, at `baseline`, not to
 * run into it. Also returns the baseline of the lowest text that the edit placed.
 */
function findMoves(block: TextBlock, baseline: number, blocks: TextBlock[]) {
    const moves: MovedObject[] = [];
    let bottom = baseline;
    for (const { block: below, distance } of pushDown(block, baseline, blocks)) {
        const [ x, y ] = toPage(below.angle, 0, -distance);
        for (const run of below.lines.flatMap((line) => line.runs)) {
            moves.push({ object: run.object, x, y });
        }
        bottom = Math.min(bottom, below.lines[below.lines.length - 1].baseline - distance);
    }
    return { moves, bottom };
}

/** Splits a line where the style or the font changes: each part is one text object. */
function splitSegments(line: StyledChar[], fontOf: Map<StyledChar, number>) {
    const segments: StyledChar[][] = [];
    for (const char of line) {
        const segment = segments.at(-1);
        if (segment && segment[0].style === char.style && fontOf.get(segment[0]) === fontOf.get(char)) {
            segment.push(char);
        } else {
            segments.push([ char ]);
        }
    }
    return segments;
}

function isWindows1252(char: string) {
    const codePoint = char.codePointAt(0) ?? 0;
    return (codePoint >= 0x20 && codePoint < 0x7F) || (codePoint >= 0xA0 && codePoint <= 0xFF)
        || WINDOWS_1252.includes(char);
}
