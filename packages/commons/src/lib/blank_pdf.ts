/** The size of a page in PDF units, 1/72 inch. */
export interface PdfPageSize {
    width: number;
    height: number;
}

const A4: PdfPageSize = { width: 595, height: 842 };
const LETTER: PdfPageSize = { width: 612, height: 792 };
/** The regions that print on Letter paper. */
const LETTER_REGIONS = [ "US", "CA", "MX", "PH", "CL", "CO", "VE", "GT", "CR", "PA", "PR", "DO", "SV", "NI" ];

/** The paper of the region that a browser language such as `en-US` names, A4 without one. */
export function getDefaultPageSize(language: string): PdfPageSize {
    const region = language.split("-").at(-1)?.toUpperCase() ?? "";
    return LETTER_REGIONS.includes(region) ? LETTER : A4;
}

/** A PDF of one empty page. It is all ASCII, so the string has the bytes of the file. */
export function createBlankPdf({ width, height }: PdfPageSize): string {
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << >> >>`
    ];
    let pdf = "%PDF-1.7\n";
    const offsets: number[] = [];
    for (const [ index, body ] of objects.entries()) {
        offsets.push(pdf.length);
        pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    }
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) {
        pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
    }
    return `${pdf}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}
