type ViewerApp = NonNullable<Window["PDFViewerApplication"]>;

/** Whether pdf.js replaced the document of the frame with one that has pages of another file. */
let hasMergedFile = false;

/**
 * Reports the edits of the _Pages_ panel of pdf.js, which `annotationStorage` does not hold: pages
 * that were moved, deleted, pasted or added from a file. Called once for each viewer.
 */
export function setupPageEditing(app: ViewerApp) {
    hasMergedFile = false;
    // The pages of a cut are in no document until they are pasted, so a save waits for the paste
    // or for the reader to dismiss the cut.
    let isCutPending = false;
    app.eventBus.on("pagesedited", ({ type }: { type: string }) => {
        const wasCutPending = isCutPending;
        if (type === "cut") {
            isCutPending = true;
        } else if (type !== "copy" && type !== "cancelCopy") {
            isCutPending = false;
        }

        if ([ "move", "delete", "paste", "cancelDelete" ].includes(type)
            || (type === "cleanSavedData" && wasCutPending)) {
            announceModified();
        }
    });

    // To add a file, pdf.js builds the merged document and opens it in place of the current one.
    let isFirstDocument = true;
    app.eventBus.on("documentloaded", () => {
        if (!isFirstDocument) {
            hasMergedFile = true;
            announceModified();
        }
        isFirstDocument = false;
    });

    app.eventBus.on("sidebarviewchanged", ({ view }: { view: number }) => {
        window.parent.postMessage({
            type: "pdfjs-viewer-page-editor",
            isOpen: view !== 0,
            loadToken: window.TRILIUM_LOAD_TOKEN,
            ntxId: window.TRILIUM_NTX_ID,
            noteId: window.TRILIUM_NOTE_ID
        } satisfies PdfViewerPageEditorMessage, window.location.origin);
    });
}

/** Whether the pages differ from those of the document that the frame loaded. */
export function hasPageEdits() {
    const app = window.PDFViewerApplication;
    return hasMergedFile || !!app?.pdfThumbnailViewer?.hasStructuralChanges();
}

/** The current number of pages; `pdfDocument.numPages` stays at that of the loaded document. */
export function getPageCount(app: ViewerApp) {
    return app.pdfDocument.pagesMapper.pagesNumber;
}

/** The bytes of the document with its annotations and its page edits. */
export async function serializeDocument(app: ViewerApp): Promise<Uint8Array> {
    const thumbnails = app.pdfThumbnailViewer;
    if (!thumbnails?.hasStructuralChanges()) {
        return app.pdfDocument.saveDocument();
    }

    const { pageInfos, copyLevels } = thumbnails.getStructuralChanges();
    const data = await app.pdfDocument.extractPages(pageInfos, copyLevels);
    if (!data) {
        throw new Error("pdf.js could not write the edited pages.");
    }
    return data;
}

/** Tells the parent that the document changed, for it to schedule a save. */
export function announceModified() {
    window.parent.postMessage({
        type: "pdfjs-viewer-document-modified",
        hasPageEdits: hasPageEdits(),
        ntxId: window.TRILIUM_NTX_ID,
        noteId: window.TRILIUM_NOTE_ID
    } satisfies PdfDocumentModifiedMessage, window.location.origin);
}
