import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createBlankPdf } from "../../commons/src/lib/blank_pdf";
import { expect, type FrameLocator, type Page, test } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

/** Covers the mode that edits the text of the document itself, with PDFium. */

const LABELS = {
    editText: "Edit text", loading: "Loading", saving: "Saving", hint: "Hint", cannotEdit: "Cannot edit",
    failed: "Failed", overflow: "Overflow", unsupportedCharacters: "No font: %s", fontSize: "Font size", bold: "Bold",
    italic: "Italic", color: "Color", undo: "Undo", redo: "Redo", done: "Done", addBlankPage: "Add blank page"
};
const BOOKING = readFileSync(join(__dirname,
    "../../../apps/edit-docs/demo/root/Trilium Demo/Trip to Rome/Hotel booking.pdf"));

test("changes the original text, saves it and takes it back", async ({ page }) => {
    const viewer = await openViewer(page, BOOKING);
    await startEditing(viewer);
    await box(viewer, "Via Labicana").click();
    const editor = viewer.locator(".tn-text-editor");
    await expect(editor).toHaveText("Via Labicana 125, 00184 Rome, Italy");
    await editor.press("ControlOrMeta+a");
    await page.keyboard.type("Ilica 1, 10000 Zagreb");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(box(viewer, "Ilica 1")).toBeVisible();
    await expect(viewer.locator(".tn-text-overlay canvas")).toBeVisible();

    const modified = await messages(page, "pdfjs-viewer-document-modified");
    expect(modified.at(-1)).toMatchObject({ hasPageEdits: true });
    const saved = await savedText(page);
    expect(saved).toContain("Ilica 1, 10000 Zagreb");
    expect(saved).not.toContain("Labicana");
    expect(saved).toContain("Hotel Colosseo");

    await viewer.locator("#tnTextUndo").click();
    await expect(box(viewer, "Via Labicana")).toBeVisible();
    expect(await savedText(page)).toContain("Via Labicana 125");
    await viewer.locator("#tnTextRedo").click();

    await viewer.locator("#tnTextDone").click();
    await expect.poll(async () => (await messages(page, "pdfjs-viewer-page-editor")).at(-1))
        .toMatchObject({ isOpen: false });
    expect(await savedText(page)).toContain("Ilica 1");
});

test("cancels, refuses characters without a font, and leaves without a change", async ({ page }) => {
    const viewer = await openViewer(page, BOOKING);
    await startEditing(viewer);
    await box(viewer, "Hotel Colosseo").click();
    await page.keyboard.type(" 漢字");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(viewer.locator(".tn-text-status")).toHaveText("No font: 漢 字");
    await expect(viewer.locator(".tn-text-editor")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(viewer.locator(".tn-text-editor")).toHaveCount(0);

    // Opening a paragraph and clicking beside it changes nothing.
    await box(viewer, "Hotel Colosseo").click();
    await clickPage(page, viewer, 0.5, 0.95);
    await expect(viewer.locator(".tn-text-editor")).toHaveCount(0);
    await viewer.locator("#tnTextDone").click();
    await expect(viewer.locator("#tnTextBar")).toHaveCount(0);
    await expect(viewer.locator("#editorModeButtons")).toBeVisible();
    expect(await savedText(page)).toContain("Hotel Colosseo");
});

test("writes a document from a blank page, with styles", async ({ page }) => {
    const viewer = await openViewer(page, Buffer.from(createBlankPdf({ width: 612, height: 792 })));
    await startEditing(viewer);
    await clickPage(page, viewer, 0.2, 0.2);
    await page.keyboard.type("Quarterly report");
    await viewer.locator("#tnTextBold").click();
    await viewer.locator("#tnTextBar input[type=number]").fill("24");
    await viewer.locator("#tnTextBar input[type=number]").press("Enter");
    await expect(viewer.locator(".tn-text-editor")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+Enter");
    await clickPage(page, viewer, 0.2, 0.4);
    await page.keyboard.type("First line");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Second line");
    await clickPage(page, viewer, 0.5, 0.9);
    await expect(box(viewer, "Second line")).toBeVisible();

    const document = await savedDocument(page);
    const { items, styles } = await (await document.getPage(1)).getTextContent();
    const texts = items.flatMap((item) => ("str" in item && item.str.trim() ? [ item ] : []));
    expect(texts.map(({ str }) => str)).toEqual([ "Quarterly report", "First line", "Second line" ]);
    expect(texts[0].height).toBeCloseTo(24, 1);
    expect(texts[1].height).toBeCloseTo(12, 1);
    expect(styles).toBeDefined();
    // The baseline is where the click was, within the height of a line.
    expect(texts[0].transform[4]).toBeGreaterThan(110);
    expect(texts[0].transform[4]).toBeLessThan(135);
    expect(Math.abs(texts[0].transform[5] - 792 * 0.8)).toBeLessThan(15);
});

test("keeps an edit when the zoom changes, and styles a part of a paragraph", async ({ page }) => {
    const viewer = await openViewer(page, BOOKING);
    await startEditing(viewer);
    await box(viewer, "Hotel Colosseo").click();
    await page.keyboard.press("Home");
    for (let i = 0; i < 5; i++) await page.keyboard.press("Shift+ArrowRight");
    await viewer.locator("#tnTextItalic").click();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(viewer.locator(".tn-text-editor")).toHaveCount(0);
    await box(viewer, "Hotel Colosseo").click();
    const slants = await viewer.locator(".tn-text-editor span").evaluateAll((spans) =>
        spans.map((span) => [ span.textContent, (span as HTMLElement).style.fontStyle ]));
    expect(slants).toEqual([ [ "Hotel ", "italic" ], [ "Colosseo", "normal" ] ]);

    await page.keyboard.press("End");
    await page.keyboard.type(" Nuovo");
    await viewer.locator("#zoomInButton").click();
    await expect(box(viewer, "Hotel Colosseo Nuovo")).toBeVisible();
    expect(await savedText(page)).toContain("Colosseo Nuovo");
});

test("adds a blank page after the current one", async ({ page }) => {
    const viewer = await openViewer(page, BOOKING);
    await viewer.locator("#viewsManagerToggleButton").click();
    await expect(viewer.locator("#tnEditTextButton")).toBeDisabled();
    await viewer.locator("#tnAddBlankPageButton").click();
    await expect(viewer.locator("#thumbnailsView .thumbnail")).toHaveCount(2);
    const document = await savedDocument(page);
    expect(document.numPages).toBe(2);
    const [ first, second ] = [ await document.getPage(1), await document.getPage(2) ];
    expect(second.view).toEqual(first.view);
});

async function openViewer(page: Page, body: Buffer) {
    await page.context().route("**/sample.pdf", (route) => route.fulfill({ body, contentType: "application/pdf" }));
    await page.addInitScript(() => {
        if (window !== window.parent) return;
        const seen: unknown[] = [];
        (window as any).seenMessages = seen;
        window.addEventListener("message", ({ data }) => seen.push(data));
    });
    await page.goto("/parent.html");
    const viewer = page.frameLocator("#viewer");
    await viewer.locator("#viewer .page canvas").first().waitFor();
    await page.evaluate((labels) => {
        document.querySelector("iframe")?.contentWindow?.postMessage(
            { type: "trilium-text-editor-labels", labels }, window.location.origin);
    }, LABELS);
    await viewer.locator("#tnEditTextButton").waitFor();
    return viewer;
}

async function startEditing(viewer: FrameLocator) {
    await viewer.locator("#tnEditTextButton").click();
    await expect(viewer.locator(".tn-text-status")).toHaveText("Hint");
    await viewer.locator(".tn-text-overlay").first().waitFor();
}

function box(viewer: FrameLocator, text: string) {
    return viewer.getByRole("button", { name: text });
}

async function clickPage(page: Page, viewer: FrameLocator, x: number, y: number) {
    const overlay = viewer.locator(".tn-text-overlay").first();
    const bounds = await overlay.boundingBox();
    if (!bounds) throw new Error("the page has no box");
    await overlay.click({ position: { x: bounds.width * x, y: bounds.height * y } });
}

function messages(page: Page, type: string): Promise<Record<string, unknown>[]> {
    return page.evaluate((wanted) => (window as any).seenMessages
        .filter((message: any) => message?.type === wanted)
        .map(({ data, ...message }: any) => message), type);
}

async function savedDocument(page: Page) {
    const count = await page.evaluate(() => (window as any).harness.blobs.length);
    await page.evaluate(() => (window as any).requestBlob());
    await page.waitForFunction((n) => (window as any).harness.blobs.length > n, count);
    const bytes = await page.evaluate(() => (window as any).harness.blobs.at(-1));
    return getDocument({ data: new Uint8Array(bytes) }).promise;
}

async function savedText(page: Page) {
    const { items } = await (await (await savedDocument(page)).getPage(1)).getTextContent();
    return items.map((item) => ("str" in item ? item.str : "")).join("");
}
