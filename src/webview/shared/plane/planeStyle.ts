export const PLANE_STYLE = `
.viewport.panning { cursor: grabbing; }
.wire-probe { fill: none; stroke: #000; visibility: hidden; pointer-events: none; }
.pulse { animation: plane-pulse 0.6s ease-out 2; }
@keyframes plane-pulse { from { box-shadow: 0 0 0 0 var(--pulse-colour, var(--vscode-focusBorder)); } to { box-shadow: 0 0 0 14px transparent; } }
@media (prefers-reduced-motion: reduce) { .pulse { animation: none; outline: 2px solid var(--pulse-colour, var(--vscode-focusBorder)); } }
.minimap { position: absolute; right: 12px; bottom: 12px; width: min(180px, 28%); height: min(120px, 22%); border-radius: 4px; cursor: pointer; background: color-mix(in srgb, var(--vscode-editorWidget-background, #252526) 88%, transparent); border: 1px solid var(--vscode-widget-border, #8885); }
@media (max-width: 480px) { .minimap { display: none; } }
.box-select { position: absolute; border: 1px solid var(--vscode-focusBorder); background: color-mix(in srgb, var(--vscode-focusBorder) 14%, transparent); pointer-events: none; }
.palette { width: 420px; }
.palette ul { max-height: 320px; }
.palette li { display: flex; flex-direction: column; padding: 3px 6px; cursor: pointer; white-space: normal; font-family: var(--vscode-font-family, sans-serif); }
.palette li.active { background: var(--vscode-list-activeSelectionBackground, #094771); color: var(--vscode-list-activeSelectionForeground, #fff); }
.palette li.palette-heading { cursor: default; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--secondary-text, var(--vscode-descriptionForeground)); padding-top: 6px; }
.palette-label { overflow-wrap: anywhere; }
.palette-detail { color: var(--secondary-text, var(--vscode-descriptionForeground)); font-size: 12px; overflow-wrap: anywhere; }
.palette-badge { margin-left: 6px; font-size: 10px; padding: 0 4px; border-radius: 3px; border: 1px solid currentColor; text-transform: uppercase; letter-spacing: 0.04em; vertical-align: 1px; }
`;
