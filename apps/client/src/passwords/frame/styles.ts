/** The stylesheet of the frame, which loads none of the app. The page sends the variables of the theme. */
export const FRAME_STYLES = `
* { box-sizing: border-box; }
html, body, #app { height: 100%; margin: 0; }
body { color: var(--main-text-color); background: var(--main-background-color); }
button, input, textarea { font: inherit; color: inherit; }
h2, p { margin: 0; }
[hidden] { display: none !important; }
button {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 32px;
    padding: 4px 12px; border: 1px solid var(--main-border-color); border-radius: 6px;
    background: transparent; cursor: pointer; white-space: nowrap;
}
button:hover { background: var(--hover-item-background-color); }
button:disabled { opacity: .5; cursor: default; }
button.primary { background: var(--main-text-color); color: var(--main-background-color); }
button.link { border: 0; padding: 0; min-height: 0; text-decoration: underline; }
button.danger { color: var(--dropdown-item-icon-destructive-color, #e5484d); }
:focus-visible { outline: 2px solid var(--input-focus-outline-color, currentColor); outline-offset: 1px; }
input, textarea {
    width: 100%; min-height: 34px; padding: 6px 10px; border: 1px solid var(--main-border-color);
    border-radius: 6px; background: var(--input-background-color, transparent);
}
textarea { min-height: 80px; resize: vertical; }
.muted { color: var(--muted-text-color); font-size: .9em; }
.error { color: var(--dropdown-item-icon-destructive-color, #e5484d); }
.gate { display: flex; flex-direction: column; gap: 14px; max-width: 380px; margin: 0 auto; padding: 12vh 16px 24px; }
.vault { display: flex; flex-direction: column; height: 100%; }
.toolbar { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px; border-bottom: 1px solid var(--main-border-color); }
.toolbar input[type=search] { flex: 1 1 180px; width: auto; }
.notice { padding: 8px 12px; border-bottom: 1px solid var(--main-border-color); }
.panes { display: flex; flex: 1; min-height: 0; }
.list { flex: 0 0 300px; margin: 0; padding: 8px; overflow: auto; list-style: none; border-inline-end: 1px solid var(--main-border-color); }
.list button {
    display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 0; width: 100%;
    padding: 7px 10px; border: 0; text-align: start;
}
.list button[aria-current=true] { background: var(--active-item-background-color, var(--hover-item-background-color)); }
.list span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.detail { flex: 1; min-width: 0; padding: 20px 24px; overflow: auto; }
.detail > * { max-width: 560px; }
.detail .form, .detail .fields { display: flex; flex-direction: column; gap: 14px; }
.heading { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 18px; }
.heading h2 { flex: 1 1 160px; min-width: 0; font-size: 1.35em; overflow-wrap: anywhere; }
.field { display: flex; flex-direction: column; gap: 4px; }
.value { display: flex; align-items: center; gap: 8px; }
.value > span, .value > input { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.secret { font-family: var(--monospace-font-family, monospace); }
.notes { white-space: pre-wrap; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; }
.empty { padding: 24px 12px; text-align: center; }
.back { display: none; }
@media (max-width: 640px) {
    .list { flex: 1; border: 0; }
    .panes.is-open .list, .panes:not(.is-open) .detail { display: none; }
    .back { display: inline-flex; }
}
`;
