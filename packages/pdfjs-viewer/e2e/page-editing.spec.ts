import { expect, type Page, test } from "@playwright/test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { buildPdf } from "../src/test/fixture_pdf";

/**
 * Covers the page edits of pdf.js' _Pages_ panel: pdf.js keeps them outside of
 * `annotationStorage`, so a save has to write the document through `extractPages()`.
 */

test.beforeEach(async ({ context }) => {
    await context.route("**/sample.pdf", (route) => route.fulfill({
        body: Buffer.from(numberedPdf([ 1, 2, 3 ])), contentType: "application/pdf"
    }));
});

test("saves a deleted page, and its undo", async ({ page }) => {
    const viewer = await openPageEditor(page);
    await selectPage(page, 2);
    await runAction(page, "Delete");

    await expect.poll(() => messages(page, "pdfjs-viewer-document-modified"))
        .toContainEqual(expect.objectContaining({ hasPageEdits: true }));
    expect(await savedPages(page)).toEqual([ "Page 1", "Page 3" ]);

    await viewer.locator("#viewsManagerStatusUndoButton").click();
    expect(await savedPages(page)).toEqual([ "Page 1", "Page 2", "Page 3" ]);
});

test("adds the pages of another file, and answers each save once", async ({ page }) => {
    const viewer = await openPageEditor(page);
    await viewer.locator("#viewsManagerAddFilePicker").setInputFiles({
        name: "other.pdf", mimeType: "application/pdf", buffer: Buffer.from(numberedPdf([ 8, 9 ]))
    });

    await expect.poll(() => messages(page, "pdfjs-viewer-document-modified"))
        .toContainEqual(expect.objectContaining({ hasPageEdits: true }));
    expect(await savedPages(page)).toEqual([ "Page 1", "Page 8", "Page 9", "Page 2", "Page 3" ]);
    await page.waitForTimeout(500);
    expect(await messages(page, "pdfjs-viewer-blob")).toHaveLength(1);
    // The client reloads the frame once the panel closes, which a merge must not look like.
    expect((await messages(page, "pdfjs-viewer-page-editor")).at(-1)).toMatchObject({ isOpen: true });
    expect((await messages(page, "pdfjs-viewer-page-info")).at(-1)).toMatchObject({ totalPages: 5 });
});

test("keeps an annotation on its page when an earlier page is deleted", async ({ page }) => {
    const viewer = await openPageEditor(page);
    await viewer.locator("#viewer .page").nth(1).scrollIntoViewIfNeeded();
    await viewer.locator("#editorInkButton").click();
    const box = await viewer.locator("#viewer .page").nth(1).boundingBox();
    if (!box) throw new Error("page 2 has no box");
    // The top of the page can be scrolled out of the frame.
    await page.mouse.move(box.x + 100, box.y + 400);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 460, { steps: 5 });
    await page.mouse.up();
    await viewer.locator("#editorInkButton").click();

    await selectPage(page, 1);
    await runAction(page, "Delete");
    // The sidebar lists the drawing on its new page, once its refresh settled.
    await expect.poll(async () => (await messages(page, "pdfjs-viewer-annotations")).at(-1))
        .toMatchObject({ annotations: [ { type: "ink", pageNumber: 1 } ] });
    const document = await savedDocument(page);
    expect(await pageTexts(document)).toEqual([ "Page 2", "Page 3" ]);
    const annotations = await (await document.getPage(1)).getAnnotations();
    expect(annotations.map(({ subtype }) => subtype)).toEqual([ "Ink" ]);
});

test("a cut is reported only once it is pasted, and closing the panel is reported", async ({ page }) => {
    const viewer = await openPageEditor(page);
    await selectPage(page, 1);
    await runAction(page, "Cut");
    await page.waitForTimeout(300);
    expect(await messages(page, "pdfjs-viewer-document-modified")).toHaveLength(0);

    await viewer.locator("#thumbnailsView .thumbnailPasteButton").last().click();
    await expect.poll(() => messages(page, "pdfjs-viewer-document-modified")).toHaveLength(1);
    expect(await savedPages(page)).toEqual([ "Page 2", "Page 3", "Page 1" ]);

    await viewer.locator("#viewsManagerToggleButton").click();
    await expect.poll(async () => (await messages(page, "pdfjs-viewer-page-editor")).at(-1))
        .toMatchObject({ isOpen: false });
});

test("saves pages that were dragged, and a copied page", async ({ page }) => {
    const viewer = await openPageEditor(page);
    const thumbnails = viewer.locator("#thumbnailsView .thumbnailImageContainer");
    const from = await thumbnails.nth(0).boundingBox();
    const to = await thumbnails.nth(1).boundingBox();
    if (!from || !to) throw new Error("a thumbnail has no box");
    await page.mouse.move(from.x + 40, from.y + 60);
    await page.mouse.down();
    await page.mouse.move(to.x + 40, to.y + to.height, { steps: 15 });
    await page.mouse.up();
    await expect.poll(() => messages(page, "pdfjs-viewer-document-modified")).toHaveLength(1);
    expect(await savedPages(page)).toEqual([ "Page 2", "Page 1", "Page 3" ]);

    await selectPage(page, 1);
    await runAction(page, "Copy");
    await viewer.locator("#thumbnailsView .thumbnailPasteButton").last().click();
    await expect.poll(() => messages(page, "pdfjs-viewer-document-modified")).toHaveLength(2);
    expect(await savedPages(page)).toEqual([ "Page 2", "Page 1", "Page 3", "Page 2" ]);
});

test("offers no page editing on a read-only document", async ({ page }) => {
    await page.goto("/parent.html");
    await page.evaluate(() => {
        const frame = document.querySelector("iframe");
        if (frame) frame.src = frame.src.replace("editable=1", "editable=0").replace("sidebar=1", "sidebar=0");
    });
    const viewer = page.frameLocator("#viewer");
    await viewer.locator("#viewer .page").first().waitFor();
    await expect(viewer.locator("#viewsManagerToggleButton")).toBeHidden();
});

async function openPageEditor(page: Page) {
    await page.addInitScript(() => {
        if (window !== window.parent) return;
        const seen: unknown[] = [];
        (window as any).seenMessages = seen;
        window.addEventListener("message", ({ data }) => seen.push(data));
    });
    await page.goto("/parent.html");
    const viewer = page.frameLocator("#viewer");
    await viewer.locator("#viewer .page canvas").first().waitFor();
    await viewer.locator("#viewsManagerToggleButton").click();
    await viewer.locator("#thumbnailsView .thumbnail").nth(2).waitFor();
    return viewer;
}

async function selectPage(page: Page, pageNumber: number) {
    await page.frameLocator("#viewer").locator("#thumbnailsView input[type=checkbox]")
        .nth(pageNumber - 1).check();
}

async function runAction(page: Page, action: "Copy" | "Cut" | "Delete") {
    const viewer = page.frameLocator("#viewer");
    await viewer.locator("#viewsManagerStatusActionButton").click();
    await viewer.locator(`#viewsManagerStatusAction${action}`).click();
}

/** The messages of a type that the viewer posted, without the bytes of a saved document. */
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

async function savedPages(page: Page) {
    return pageTexts(await savedDocument(page));
}

async function pageTexts(document: Awaited<ReturnType<typeof savedDocument>>) {
    const texts: string[] = [];
    for (let i = 1; i <= document.numPages; i++) {
        const { items } = await (await document.getPage(i)).getTextContent();
        texts.push(items.map((item) => ("str" in item ? item.str : "")).join(""));
    }
    return texts;
}

/** A document with one page for each of `numbers`, which prints `Page <number>`. */
function numberedPdf(numbers: number[]) {
    const pageIds = numbers.map((_, index) => 4 + index * 2);
    return buildPdf([
        "<< /Type /Catalog /Pages 2 0 R >>",
        `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${numbers.length} >>`,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ...numbers.flatMap((number, index) => {
            const content = `BT /F1 36 Tf 72 700 Td (Page ${number}) Tj ET`;
            return [
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
                    + `/Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[index] + 1} 0 R >>`,
                `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
            ];
        })
    ]);
}
