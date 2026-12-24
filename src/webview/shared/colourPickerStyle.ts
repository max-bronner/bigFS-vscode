export const COLOUR_PICKER_STYLE = `
button.colour-swatch { position: relative; display: inline-block; flex: none; width: 26px; height: 20px; padding: 0; margin: 0; vertical-align: middle; border: 1px solid var(--vscode-input-border, var(--vscode-panel-border, GrayText)); border-radius: 3px; background: var(--vscode-input-background); cursor: pointer; overflow: hidden; }
button.colour-swatch:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
button.colour-swatch:disabled { opacity: 0.5; cursor: default; }
button.colour-swatch[hidden] { display: none; }
.colour-swatch-fill { position: absolute; inset: 2px; border-radius: 1px; }
button.colour-swatch, .colour-picker { --colour-checker: var(--vscode-editorWidget-border, var(--vscode-panel-border, rgba(128, 128, 128, 0.5))); }
.colour-checkers { background-image: repeating-conic-gradient(var(--colour-checker) 0 25%, transparent 0 50%); background-size: 8px 8px; }
.colour-picker { position: fixed; z-index: 1000; box-sizing: border-box; width: 232px; padding: 8px; display: flex; flex-direction: column; gap: 8px; color: var(--vscode-editorWidget-foreground, var(--vscode-foreground)); background: var(--vscode-editorWidget-background, var(--vscode-editor-background, Canvas)); border: 1px solid var(--vscode-editorWidget-border, var(--vscode-widget-border, var(--vscode-panel-border, GrayText))); border-radius: 4px; box-shadow: 0 2px 8px var(--vscode-widget-shadow); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size, 13px); }
.colour-picker:focus { outline: none; }
.colour-square { position: relative; height: 140px; border-radius: 2px; touch-action: none; cursor: crosshair; background-image: linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent); }
.colour-strip { position: relative; height: 12px; border-radius: 2px; touch-action: none; cursor: ew-resize; }
.colour-hue { background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00); }
.colour-alpha-fill { position: absolute; inset: 0; border-radius: 2px; }
.colour-square:focus-visible, .colour-strip:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
.colour-thumb { position: absolute; box-sizing: border-box; pointer-events: none; border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.6), inset 0 0 0 1px rgba(0, 0, 0, 0.6); }
.colour-square .colour-thumb { width: 12px; height: 12px; margin: -6px 0 0 -6px; border-radius: 50%; }
.colour-strip .colour-thumb { top: -2px; bottom: -2px; width: 6px; margin-left: -3px; border-radius: 2px; }
.colour-row { display: flex; gap: 4px; align-items: center; }
.colour-compare { display: flex; flex: none; width: 40px; height: 22px; border-radius: 2px; overflow: hidden; border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); }
.colour-compare > span { flex: 1; }
.colour-picker input { box-sizing: border-box; min-width: 0; height: 22px; padding: 1px 4px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); border-radius: 2px; font: inherit; font-variant-numeric: tabular-nums; }
.colour-picker input:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
.colour-picker input.invalid { border-color: var(--vscode-inputValidation-errorBorder); }
.colour-hex { flex: 1; font-family: var(--vscode-editor-font-family, monospace); }
.colour-channels { display: grid; gap: 4px; }
.colour-channel { display: flex; flex-direction: column; gap: 1px; font-size: 11px; color: var(--vscode-descriptionForeground); text-align: center; }
.colour-channel input { width: 100%; text-align: right; }
.colour-picker button { flex: none; height: 22px; min-width: 22px; padding: 0 4px; color: var(--vscode-foreground); background: transparent; border: 1px solid transparent; border-radius: 3px; cursor: pointer; font: inherit; }
.colour-picker button:hover { background: var(--vscode-toolbar-hoverBackground); }
.colour-picker button:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
.colour-recent { display: flex; flex-wrap: wrap; gap: 4px; }
.colour-recent:empty { display: none; }
.colour-recent button { position: relative; width: 18px; height: 18px; min-width: 0; padding: 0; border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); overflow: hidden; }
`;
