import { describe, expect, it } from "vitest";

import {
    groupIntoBlocks, readBlock, type StyledChar, type TextBlock, type TextRun, type TextStyle, wrapChars
} from "./layout";

const STYLE: TextStyle = {
    font: 1, family: "sans", bold: false, italic: false, size: 10, stretch: 1, color: [ 0, 0, 0, 255 ]
};

describe("groupIntoBlocks", () => {
    it("joins the lines of a paragraph, and starts another after a short line", () => {
        const blocks = groupIntoBlocks([
            run("An indented first line of text", 20, 100), run("that goes on to the second line", 0, 88),
            run("and ends.", 0, 76), run("Another paragraph starts right here.", 0, 64)
        ]);
        expect(blocks.map(textOf)).toEqual([
            "An indented first line of text that goes on to the second line and ends.",
            "Another paragraph starts right here."
        ]);
        expect(blocks[0]).toMatchObject({ left: 0, leading: 12, isCentered: false });
    });

    it("keeps columns, sizes and distant lines apart", () => {
        const blocks = groupIntoBlocks([
            run("Check-in", 0, 100), run("Tuesday, May 12", 120, 100),
            run("Check-out", 0, 60), run("Title", 0, 40, { size: 20 }), run("Body", 0, 25)
        ]);
        expect(blocks.map(textOf)).toEqual([ "Check-in", "Tuesday, May 12", "Check-out", "Title", "Body" ]);
    });

    it("joins the pieces of a line, with a space only where the page shows one", () => {
        const [ block ] = groupIntoBlocks([ run("V", 0, 100), run("ia", 5, 100), run("Roma", 18, 100) ]);
        expect(textOf(block)).toBe("Via Roma");
        const [ shared ] = groupIntoBlocks([ run("Hotel ", 0, 100), run(" Roma", 25, 100) ]);
        expect(textOf(shared)).toBe("Hotel Roma");
    });

    it("recognizes centered lines", () => {
        const [ block ] = groupIntoBlocks([ run("A centered heading line", 0, 100), run("over two lines", 22.5, 88) ]);
        expect(block.lines).toHaveLength(2);
        expect(block.isCentered).toBe(true);
    });
});

describe("wrapChars", () => {
    const wrap = (text: string, width: number) => wrapChars(chars(text), width, () => 1)
        .map((line) => line.map(({ char }) => char).join(""));

    it("breaks at spaces, at line breaks and inside a word that is too long", () => {
        expect(wrap("one two three", 7)).toEqual([ "one two", "three" ]);
        expect(wrap("one\n\ntwo", 7)).toEqual([ "one", "", "two" ]);
        expect(wrap("abcdefgh ij", 3)).toEqual([ "abc", "def", "gh", "ij" ]);
        expect(wrap("", 7)).toEqual([ "" ]);
    });
});

/** A run whose glyphs are half as wide as the font is high. */
function run(text: string, along: number, up: number, style: Partial<TextStyle> = {}): TextRun {
    const merged = { ...STYLE, ...style };
    return { object: 0, text, style: merged, angle: 0, along, up, width: text.length * merged.size / 2 };
}

function chars(text: string): StyledChar[] {
    return [ ...text ].map((char) => ({ char, style: STYLE }));
}

function textOf(block: TextBlock) {
    return readBlock(block).chars.map(({ char }) => char).join("");
}
