import { createBlankPdf } from "@triliumnext/commons/src/lib/blank_pdf.js";

type ViewerApp = NonNullable<Window["PDFViewerApplication"]>;

/** Whether pdf.js replaced the document of the frame with one that has pages of another file. */
let hasMergedFile = false;

/** The document as the text editor holds it, which pdf.js does not know. */
export interface EditedDocument {
    isModified(): boolean;
    save(): Uint8Array;
}

let editedDocument: EditedDocument | null = null;

/** Makes every save write `document` instead of the one of pdf.js, or stops that with `null`. */
export function setEditedDocument(document: EditedDocument | null) {
    editedDocument = document;
}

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

    app.eventBus.on("sidebarviewchanged", ({ view }: { view: number }) => announcePageEditor(view !== 0));
}

/** Tells the parent that the reader started or finished to edit the pages or their text. */
export function announcePageEditor(isOpen: boolean) {
    window.parent.postMessage({
        type: "pdfjs-viewer-page-editor",
        isOpen,
        loadToken: window.TRILIUM_LOAD_TOKEN,
        ntxId: window.TRILIUM_NTX_ID,
        noteId: window.TRILIUM_NOTE_ID
    } satisfies PdfViewerPageEditorMessage, window.location.origin);
}

/** Whether the pages or their text differ from those of the document that the frame loaded. */
export function hasPageEdits() {
    const app = window.PDFViewerApplication;
    return hasMergedFile || !!editedDocument?.isModified() || !!app?.pdfThumbnailViewer?.hasStructuralChanges();
}

/** The current number of pages; `pdfDocument.numPages` stays at that of the loaded document. */
export function getPageCount(app: ViewerApp) {
    return app.pdfDocument.pagesMapper.pagesNumber;
}

/** The bytes of the document with its annotations, its page edits and the edits of its text. */
export async function serializeDocument(app: ViewerApp): Promise<Uint8Array> {
    if (editedDocument) {
        return editedDocument.save();
    }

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

/**
 * Adds a button to the _Pages_ panel that inserts an empty page after the current one, of the same
 * size. It hands pdf.js a blank PDF as if the reader had picked that file.
 */
export function addBlankPageButton(label: string) {
    const addFileButton = document.getElementById("viewsManagerAddFileButton");
    const picker = document.getElementById("viewsManagerAddFilePicker");
    if (!addFileButton || !(picker instanceof HTMLInputElement)) return;

    const button = document.createElement("button");
    button.id = "tnAddBlankPageButton";
    button.className = "toolbarButton viewsManagerButton";
    button.type = "button";
    button.title = label;
    button.ariaLabel = label;
    button.addEventListener("click", () => {
        const viewer = window.PDFViewerApplication?.pdfViewer;
        const viewBox = viewer?.getPageView(viewer.currentPageNumber - 1)?.viewport.viewBox;
        const [ left, bottom, right, top ] = viewBox ?? [ 0, 0, 595, 842 ];
        const pdf = createBlankPdf({ width: right - left, height: top - bottom });
        const files = new DataTransfer();
        files.items.add(new File([ pdf ], "blank.pdf", { type: "application/pdf" }));
        picker.files = files.files;
        picker.dispatchEvent(new Event("change"));
    });
    addFileButton.before(button);
    // pdf.js shows its button only where the panel lists the pages.
    const sync = () => {
        button.hidden = addFileButton.hidden;
    };
    new MutationObserver(sync).observe(addFileButton, { attributes: true, attributeFilter: [ "hidden" ] });
    sync();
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
