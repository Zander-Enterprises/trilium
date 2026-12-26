/**
 * The layout half of the text editor: groups the text objects of a page into paragraphs, and wraps
 * an edited paragraph into lines again. It knows nothing about PDFium.
 *
 * Positions are in the frame of the text: `along` its direction and `up` from it, in PDF units.
 * For horizontal text that is the x and y of the page.
 */

export type FontFamily = "sans" | "serif" | "mono";

export interface TextStyle {
    /** The font of the document that the text uses, or 0 for a standard font of `family`. */
    font: number;
    family: FontFamily;
    bold: boolean;
    italic: boolean;
    /** The height of the font on the page, in PDF units. */
    size: number;
    /** The width of a glyph relative to its natural width at `size`. */
    stretch: number;
    /** Red, green, blue and alpha, from 0 to 255. */
    color: [ number, number, number, number ];
}

/** One text object of the page. */
export interface TextRun {
    object: number;
    text: string;
    style: TextStyle;
    /** The direction of the text in radians, counterclockwise. */
    angle: number;
    along: number;
    up: number;
    width: number;
}

export interface TextLine {
    runs: TextRun[];
    left: number;
    right: number;
    baseline: number;
}

/** A paragraph: the unit that is edited. */
export interface TextBlock {
    angle: number;
    lines: TextLine[];
    left: number;
    right: number;
    /** The distance between two baselines. */
    leading: number;
    isCentered: boolean;
}

export interface StyledChar {
    char: string;
    style: TextStyle;
}

/** The distance between baselines of a one-line block, relative to its font size. */
const DEFAULT_LEADING = 1.2;

/** Groups the text objects of a page into the paragraphs they print. */
export function groupIntoBlocks(runs: TextRun[]): TextBlock[] {
    const blocks: TextBlock[] = [];
    for (const lines of groupIntoLines(runs).values()) {
        const open: TextBlock[] = [];
        for (const line of lines) {
            const block = open.find((candidate) => continuesBlock(candidate, line));
            if (block) {
                addLine(block, line);
            } else {
                const created = createBlock(line);
                open.push(created);
                blocks.push(created);
            }
        }
    }
    for (const block of blocks) {
        block.isCentered = isCentered(block);
    }
    return blocks;
}

/**
 * The characters of a block, and the index at which each line starts. Lines are joined by a space,
 * unless a hyphen ends the line.
 */
export function readBlock(block: TextBlock): { chars: StyledChar[]; lineStarts: number[] } {
    const chars: StyledChar[] = [];
    const lineStarts: number[] = [];
    for (const line of block.lines) {
        const last = chars.at(-1);
        if (last && last.char !== " " && last.char !== "-") {
            chars.push({ char: " ", style: last.style });
        }
        lineStarts.push(chars.length);

        let end: number | null = null;
        for (const run of line.runs) {
            const previous = chars.at(-1);
            const hasGap = end !== null && run.along - end > run.style.size * 0.15;
            if (hasGap && previous && previous.char !== " " && !run.text.startsWith(" ")) {
                chars.push({ char: " ", style: previous.style });
            }
            // PDFium reports the space between two objects as a part of both.
            const text = previous?.char === " " ? run.text.replace(/^ /, "") : run.text;
            for (const char of text) {
                chars.push({ char, style: run.style });
            }
            end = run.along + run.width;
        }
    }
    while (chars.at(-1)?.char === " ") {
        chars.pop();
    }
    return { chars, lineStarts };
}

/** The index of the first character that differs, or `null` when nothing changed. */
export function findFirstChange(before: StyledChar[], after: StyledChar[]): number | null {
    const shared = Math.min(before.length, after.length);
    for (let i = 0; i < shared; i++) {
        if (before[i].char !== after[i].char || !isSameStyle(before[i].style, after[i].style)) {
            return i;
        }
    }
    return before.length === after.length ? null : shared;
}

/**
 * Breaks characters into lines no wider than `maxWidth`. A line breaks at spaces and at `\n`, and
 * inside a word only when the word alone is too wide.
 */
export function wrapChars(
    chars: StyledChar[], maxWidth: number, measure: (char: StyledChar) => number
): StyledChar[][] {
    const lines: StyledChar[][] = [];
    let line: StyledChar[] = [];
    let width = 0;
    let lastSpace = -1;

    const startLine = (carried: StyledChar[]) => {
        line = carried;
        width = carried.reduce((sum, char) => sum + measure(char), 0);
        lastSpace = -1;
    };

    for (const char of chars) {
        if (char.char === "\n") {
            lines.push(line);
            startLine([]);
            continue;
        }

        const charWidth = measure(char);
        if (char.char === " ") {
            lastSpace = line.length;
        } else if (width + charWidth > maxWidth && line.length > 0) {
            if (lastSpace >= 0) {
                lines.push(line.slice(0, lastSpace));
                startLine(line.slice(lastSpace + 1));
            } else {
                lines.push(line);
                startLine([]);
            }
        }
        line.push(char);
        width += charWidth;
    }
    lines.push(line);
    return lines.map(trimEnd);
}

/**
 * The paragraphs below `block` that must move down, and how far, when the last baseline of the
 * block becomes `baseline`. The free space between two paragraphs takes up what it can.
 */
export function pushDown(
    block: TextBlock, baseline: number, blocks: TextBlock[]
): { block: TextBlock; distance: number }[] {
    const lastBaseline = block.lines[block.lines.length - 1].baseline;
    if (baseline >= lastBaseline - 0.01) return [];

    const placed = [ { left: block.left, right: block.right, before: lastBaseline, after: baseline } ];
    const moves: { block: TextBlock; distance: number }[] = [];
    const isBelow = (candidate: TextBlock) => Math.abs(candidate.angle - block.angle) < 0.01
        && candidate.lines[0].baseline < lastBaseline - 0.01;
    const below = blocks.filter(isBelow).sort((a, b) => b.lines[0].baseline - a.lines[0].baseline);
    for (const next of below) {
        const first = next.lines[0].baseline;
        const size = getLineSize(next.lines[0]);
        let distance = 0;
        for (const above of placed) {
            if (above.left >= next.right || above.right <= next.left || above.before <= first) continue;
            // Text that was closer than a line stays as close as it was.
            const spacing = Math.min(above.before - first, Math.max(size * 1.5, block.leading));
            distance = Math.max(distance, first - (above.after - spacing));
        }
        if (distance < 0.01) continue;
        const last = next.lines[next.lines.length - 1].baseline;
        placed.push({ left: next.left, right: next.right, before: last, after: last - distance });
        moves.push({ block: next, distance });
    }
    return moves;
}

export function isSameStyle(a: TextStyle, b: TextStyle) {
    return a === b || (a.font === b.font && a.family === b.family && a.bold === b.bold
        && a.italic === b.italic && Math.abs(a.size - b.size) < 0.01
        && Math.abs(a.stretch - b.stretch) < 0.01
        && a.color.every((channel, index) => channel === b.color[index]));
}

/** The position on the page of a point in the frame of text that runs at `angle`. */
export function toPage(angle: number, along: number, up: number): [ number, number ] {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return [ along * cos - up * sin, along * sin + up * cos ];
}

/** The inverse of {@link toPage}. */
export function fromPage(angle: number, x: number, y: number): [ number, number ] {
    return toPage(-angle, x, y);
}

/** The lines of each direction of text, from the top down. */
function groupIntoLines(runs: TextRun[]) {
    const byAngle = new Map<number, TextRun[]>();
    for (const run of runs) {
        const key = Math.round(run.angle * 180 / Math.PI);
        const group = byAngle.get(key);
        if (group) {
            group.push(run);
        } else {
            byAngle.set(key, [ run ]);
        }
    }

    const linesByAngle = new Map<number, TextLine[]>();
    for (const [ angle, group ] of byAngle) {
        const rows: TextRun[][] = [];
        for (const run of group.sort((a, b) => b.up - a.up)) {
            const row = rows.at(-1);
            if (row && Math.abs(row[0].up - run.up) <= Math.min(row[0].style.size, run.style.size) * 0.2) {
                row.push(run);
            } else {
                rows.push([ run ]);
            }
        }
        linesByAngle.set(angle, rows.flatMap(splitRow));
    }
    return linesByAngle;
}

/** Splits the text on one baseline at the wide gaps that separate columns and table cells. */
function splitRow(row: TextRun[]): TextLine[] {
    const lines: TextLine[] = [];
    for (const run of row.sort((a, b) => a.along - b.along)) {
        const line = lines.at(-1);
        const gap = line ? run.along - line.right : 0;
        if (line && gap < run.style.size * 1.5 && gap > -run.style.size) {
            line.runs.push(run);
            line.right = Math.max(line.right, run.along + run.width);
        } else {
            lines.push({
                runs: [ run ], left: run.along, right: run.along + run.width, baseline: run.up
            });
        }
    }
    return lines.filter((line) => line.runs.some((run) => run.text.trim()));
}

function createBlock(line: TextLine): TextBlock {
    return {
        angle: line.runs[0].angle,
        lines: [ line ],
        left: line.left,
        right: line.right,
        leading: getLineSize(line) * DEFAULT_LEADING,
        isCentered: false
    };
}

/** Whether `line` is the next line of the paragraph `block`. */
function continuesBlock(block: TextBlock, line: TextLine) {
    const last = block.lines[block.lines.length - 1];
    const size = getLineSize(last);
    const distance = last.baseline - line.baseline;
    if (Math.abs(getLineSize(line) - size) > size * 0.1 || distance < size * 0.8) return false;

    const isEvenlySpaced = block.lines.length > 1
        ? Math.abs(distance - block.leading) < size * 0.15
        : distance < size * 1.9;
    if (!isEvenlySpaced) return false;

    const isAligned = Math.abs(line.left - block.left) < size * 0.5;
    // The first line of a paragraph can be indented or outdented.
    const isAfterIndent = block.lines.length === 1 && Math.abs(line.left - last.left) < size * 4;
    const isBelowCenter = Math.abs(getCenter(line) - getCenter(last)) < size * 0.3;
    if (!isAligned && !isAfterIndent && !isBelowCenter) return false;

    // A line that had room for the next word was ended on purpose.
    const [ firstWord ] = line.runs.map((run) => run.text).join("").trimStart().split(" ");
    const firstWordWidth = firstWord.length * size * 0.45;
    const right = Math.max(block.right, line.right);
    return last.right + firstWordWidth > right - size * 0.5;
}

function addLine(block: TextBlock, line: TextLine) {
    const last = block.lines[block.lines.length - 1];
    if (block.lines.length === 1) {
        block.leading = last.baseline - line.baseline;
        // The lines after the first tell where the text of the paragraph starts.
        block.left = line.left;
    }
    block.lines.push(line);
    block.right = Math.max(block.right, line.right);
}

function isCentered({ lines }: TextBlock) {
    if (lines.length < 2) return false;
    const size = getLineSize(lines[0]);
    const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
    return spread(lines.map((line) => line.left)) > size * 0.5
        && spread(lines.map(getCenter)) < size * 0.3;
}

function getCenter(line: TextLine) {
    return (line.left + line.right) / 2;
}

/** The font size of most of the line. */
export function getLineSize(line: TextLine) {
    const longest = line.runs.reduce((a, b) => (b.text.length > a.text.length ? b : a));
    return longest.style.size;
}

function trimEnd(line: StyledChar[]) {
    let end = line.length;
    while (end > 0 && line[end - 1].char === " ") {
        end--;
    }
    return line.slice(0, end);
}
