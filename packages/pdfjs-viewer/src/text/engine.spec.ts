import { readFileSync } from "fs";
import { createRequire } from "module";
import { dirname, join } from "path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, describe, expect, it } from "vitest";

import { buildPdf } from "../test/fixture_pdf";
import { openTextDocument, TextDocument, UnreadableDocumentError, UnsupportedTextError } from "./engine";
import { readBlock, type StyledChar, type TextBlock, type TextStyle } from "./layout";

const require = createRequire(import.meta.url);
const open: TextDocument[] = [];

afterEach(() => {
    for (const document of open.splice(0)) {
        document.close();
    }
});

describe("editing a paragraph", () => {
    it("wraps the text again, keeps its color and leaves the rest of the page alone", async () => {
        const document = await load(paragraphPdf());
        const blocks = document.getBlocks(0);
        expect(blocks.map(textOf)).toEqual([
            "Heading", "The quick brown fox jumps over the lazy dog and runs back home again.", "Footer"
        ]);
        expect(blocks[1].lines).toHaveLength(2);

        const { chars } = readBlock(blocks[1]);
        const at = textOf(blocks[1]).indexOf("fox");
        const added = [ ..."red and white " ].map((char) => ({ char, style: chars[at].style }));
        await document.replaceBlock(0, blocks[1], [ ...chars.slice(0, at), ...added, ...chars.slice(at) ]);

        const [ heading, edited, footer ] = document.getBlocks(0);
        expect(textOf(edited)).toBe(
            "The quick brown red and white fox jumps over the lazy dog and runs back home again.");
        expect(edited.lines.length).toBeGreaterThan(2);
        expect(edited.right).toBeLessThanOrEqual(blocks[1].right + 1);
        expect(edited.leading).toBeCloseTo(16, 1);
        expect(edited.lines[0].runs[0].style.color).toEqual([ 255, 0, 0, 255 ]);
        expect([ textOf(heading), textOf(footer) ]).toEqual([ "Heading", "Footer" ]);
        expect(await textWithPdfJs(document.save())).toContain("brown red and white fox");
    });

    it("keeps the lines above the change, and undoes and redoes", async () => {
        const document = await load(paragraphPdf());
        const [ , block ] = document.getBlocks(0);
        const { chars } = readBlock(block);
        expect(await document.replaceBlock(0, block, [ ...chars ])).toMatchObject({ isChanged: false });
        expect(document.canUndo).toBe(false);

        await document.replaceBlock(0, block, chars.slice(0, -1));
        expect(document.getBlocks(0)[1].lines[0].runs[0].object).toBe(block.lines[0].runs[0].object);
        expect(textOf(document.getBlocks(0)[1])).toMatch(/home again$/);

        expect(document.undo()).toBe(0);
        expect(textOf(document.getBlocks(0)[1])).toMatch(/home again\.$/);
        expect(document.redo()).toBe(0);
        expect(textOf(document.getBlocks(0)[1])).toMatch(/home again$/);
        expect(document.redo()).toBeNull();
    });

    it("moves the text below a longer paragraph down, and back up with an undo", async () => {
        const document = await load(contentPdf([
            "BT /F1 12 Tf 72 700 Td (First paragraph.) Tj ET", "BT /F1 12 Tf 72 670 Td (Right below it.) Tj ET",
            "BT /F1 12 Tf 72 400 Td (Far away.) Tj ET"
        ].join("\n")));
        const [ first ] = document.getBlocks(0);
        const { style } = readBlock(first).chars[0];
        const baselines = () => document.getBlocks(0).map((block) => Math.round(block.lines[0].baseline));
        expect(await document.replaceBlock(0, first, styled("One\ntwo\nthree\nfour", style)))
            .toEqual({ isChanged: true, isOverflowing: false });
        expect(baselines().slice(-2)).toEqual([ 639, 400 ]);
        document.undo();
        expect(baselines()).toEqual([ 700, 670, 400 ]);

        const [ again ] = document.getBlocks(0);
        expect(await document.replaceBlock(0, again, styled("line\n".repeat(60), style)))
            .toMatchObject({ isOverflowing: true });
    });

    it("keeps the hyphen at the end of a line", async () => {
        const document = await load(contentPdf(
            "BT /F1 12 Tf 72 700 Td (It is the result of a five-) Tj ET BT /F1 12 Tf 72 686 Td (dollar bet over highballs) Tj ET"));
        expect(document.getBlocks(0).map(textOf)).toEqual([ "It is the result of a five-dollar bet over highballs" ]);
    });

    it("removes a paragraph whose text is deleted", async () => {
        const document = await load(paragraphPdf());
        await document.replaceBlock(0, document.getBlocks(0)[1], []);
        expect(document.getBlocks(0).map(textOf)).toEqual([ "Heading", "Footer" ]);
        expect(await textWithPdfJs(document.save())).not.toContain("quick");
    });
});

describe("fonts", () => {
    it("prints a word in another font when the embedded font lacks a letter", async () => {
        const document = await load(new Uint8Array(readFileSync(join(__dirname,
            "../../../../apps/edit-docs/demo/root/Trilium Demo/Trip to Rome/Hotel booking.pdf"))));
        const block = findBlock(document, "Via Labicana");
        const { chars } = readBlock(block);
        const embedded = chars[0].style;
        await document.replaceBlock(0, block, styled("Via Zagreb 125, 00184 Žižkov, Αθήνα", embedded));

        const edited = findBlock(document, "Via Zagreb");
        expect(textOf(edited)).toBe("Via Zagreb 125, 00184 Žižkov, Αθήνα");
        const fontOf = (word: string) =>
            edited.lines[0].runs.find((run) => run.text.includes(word))?.style.font;
        expect(fontOf("Via")).toBe(embedded.font);
        expect(fontOf("Zagreb")).not.toBe(embedded.font);
        expect(fontOf("Αθήνα")).not.toBe(fontOf("Zagreb"));
        expect(await textWithPdfJs(document.save())).toContain("Zagreb 125, 00184 Žižkov, Αθήνα");
    });

    it("refuses characters that no font has, and changes nothing", async () => {
        const document = await load(paragraphPdf());
        const [ heading ] = document.getBlocks(0);
        const { chars } = readBlock(heading);
        await expect(document.replaceBlock(0, heading, styled("漢字", chars[0].style)))
            .rejects.toThrow(UnsupportedTextError);
        expect(document.canUndo).toBe(false);
        expect(textOf(document.getBlocks(0)[0])).toBe("Heading");
    });
});

it("adds text to an empty page, in the chosen style", async () => {
    const document = await load(buildPdf([
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>"
    ]));
    const style: TextStyle = {
        font: 0, family: "serif", bold: true, italic: false, size: 18, stretch: 1, color: [ 0, 0, 255, 255 ]
    };
    expect(await document.addText(0, 72, 700, 0, styled("  ", style))).toMatchObject({ isChanged: false });
    expect(await document.addText(0, 72, 700, 0, styled("First line\nSecond line", style)))
        .toEqual({ isChanged: true, isOverflowing: false });

    const reopened = await load(document.save());
    const lines = reopened.getBlocks(0).flatMap((block) => block.lines);
    expect(lines.map((line) => line.runs.map((run) => run.text).join(""))).toEqual([ "First line", "Second line" ]);
    expect(lines[0].left).toBeCloseTo(72, 1);
    expect(lines[0].baseline).toBeCloseTo(700, 1);
    expect(lines[0].runs[0].style).toMatchObject({
        family: "serif", bold: true, size: 18, color: [ 0, 0, 255, 255 ]
    });
});

it("reads and edits rotated text in its own direction", async () => {
    const document = await load(contentPdf("BT /F1 12 Tf 0 1 -1 0 100 200 Tm (Sideways) Tj ET"));
    const [ block ] = document.getBlocks(0);
    expect(block.angle).toBeCloseTo(Math.PI / 2);
    await document.replaceBlock(0, block, styled("Still sideways", readBlock(block).chars[0].style));
    const [ edited ] = document.getBlocks(0);
    expect(textOf(edited)).toBe("Still sideways");
    expect(edited.angle).toBeCloseTo(Math.PI / 2);
    expect([ edited.left, edited.lines[0].baseline ]).toEqual([ expect.closeTo(200, 1), expect.closeTo(-100, 1) ]);
});

it("does not offer the invisible text of a scan, nor open a document with a password", async () => {
    const document = await load(contentPdf("BT /F1 12 Tf 3 Tr 72 700 Td (Recognized) Tj ET"));
    expect(document.getBlocks(0)).toEqual([]);
    await expect(load(new Uint8Array(readFileSync(join(__dirname, "../test/encrypted_user_password.pdf")))))
        .rejects.toThrow(UnreadableDocumentError);
});

async function load(bytes: Uint8Array) {
    const wasm = readFileSync(require.resolve("@embedpdf/pdfium/pdfium.wasm"));
    const fonts = join(dirname(require.resolve("pdfjs-dist/package.json")), "standard_fonts");
    const document = await openTextDocument(bytes, {
        wasm: new Uint8Array(wasm).buffer,
        loadUnicodeFont: async () => new Uint8Array(readFileSync(join(fonts, "LiberationSans-Regular.ttf"))).buffer
    });
    open.push(document);
    return document;
}

function textOf(block: TextBlock) {
    return readBlock(block).chars.map(({ char }) => char).join("");
}

function findBlock(document: TextDocument, text: string) {
    const block = document.getBlocks(0).find((candidate) => textOf(candidate).includes(text));
    if (!block) throw new Error(`No paragraph has "${text}"`);
    return block;
}

function styled(text: string, style: TextStyle): StyledChar[] {
    return [ ...text ].map((char) => ({ char, style }));
}

async function textWithPdfJs(bytes: Uint8Array) {
    const document = await getDocument({ data: bytes }).promise;
    const { items } = await (await document.getPage(1)).getTextContent();
    return items.map((item) => ("str" in item ? item.str + (item.hasEOL ? " " : "") : "")).join("").replace(/\s+/g, " ");
}

function paragraphPdf() {
    return contentPdf([
        "BT /F1 20 Tf 72 740 Td (Heading) Tj ET",
        "BT 1 0 0 rg /F1 12 Tf 72 700 Td (The quick brown fox jumps over the) Tj ET",
        "BT 1 0 0 rg /F1 12 Tf 72 684 Td (lazy dog and runs back home again.) Tj ET",
        "BT 0 g /F1 9 Tf 72 40 Td (Footer) Tj ET"
    ].join("\n"));
}

function contentPdf(content: string) {
    return buildPdf([
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            + "/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
    ]);
}
