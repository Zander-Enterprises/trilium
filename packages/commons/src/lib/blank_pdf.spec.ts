import { describe, expect, it } from "vitest";

import { createBlankPdf, getDefaultPageSize } from "./blank_pdf.js";

describe("blank PDF", () => {
    it("writes one page whose cross-reference table points at every object", () => {
        const pdf = createBlankPdf({ width: 612, height: 792 });
        expect(pdf.startsWith("%PDF-")).toBe(true);
        expect(pdf).toMatch(/\/MediaBox \[ ?0 0 612 792 ?\]/);

        const offsets = [ ...pdf.matchAll(/^(\d{10}) 00000 n/gm) ].map((match) => Number(match[1]));
        expect(offsets.length).toBeGreaterThan(2);
        for (const [ index, offset ] of offsets.entries()) {
            expect(pdf.slice(offset).startsWith(`${index + 1} 0 obj`)).toBe(true);
        }
        const start = Number(/startxref\s+(\d+)/.exec(pdf)?.[1]);
        expect(pdf.slice(start).startsWith("xref")).toBe(true);
    });

    it("takes Letter where it is the custom and A4 elsewhere", () => {
        expect(getDefaultPageSize("en-US").height).toBe(792);
        expect(getDefaultPageSize("de-DE").height).toBeGreaterThan(800);
    });
});
