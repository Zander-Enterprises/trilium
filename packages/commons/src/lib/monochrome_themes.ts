/** A built-in single-color-scheme theme: a palette over a Next theme, in `theme-<id>.css`. */
export interface MonochromeTheme {
    /** The value of the `theme` option. */
    id: string;
    /** The Next theme whose stylesheet loads first. */
    base: "next-light" | "next-dark";
    scheme: "light" | "dark";
    icon: string;
}

export const MONOCHROME_THEMES: readonly MonochromeTheme[] = [
    { id: "mono-black", base: "next-dark", scheme: "dark", icon: "bx bxs-circle" }
];

/** The `theme` option of a new database. */
export const DEFAULT_THEME = "mono-black";

export function getMonochromeTheme(theme: string | null | undefined): MonochromeTheme | undefined {
    return MONOCHROME_THEMES.find(({ id }) => id === theme);
}
