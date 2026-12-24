export const TEXTURE_TOOLS_STYLE = `
.texture-thumb-button { flex: none; padding: 0; border: none; background: none; line-height: 0; cursor: pointer; }
.texture-thumb-button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }

.texture-picker { position: fixed; z-index: 40; box-sizing: border-box; width: 380px; display: flex; flex-direction: column; color: var(--vscode-editorWidget-foreground, var(--vscode-foreground)); background: var(--vscode-editorWidget-background, var(--vscode-editor-background, Canvas)); border: 1px solid var(--vscode-editorWidget-border, var(--vscode-widget-border, var(--vscode-panel-border))); border-radius: 4px; box-shadow: 0 2px 8px var(--vscode-widget-shadow); }
.texture-picker-head, .texture-picker-foot { display: flex; align-items: center; gap: 6px; padding: 6px; }
.texture-picker-head input { flex: 1; min-width: 0; }
.texture-picker-foot { border-top: 1px solid var(--vscode-panel-border); }
.texture-picker-picked { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; opacity: 0.85; }
button.texture-picker-use:not(:disabled) { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
.texture-picker-body { flex: 1; min-height: 0; overflow-y: auto; padding: 0 6px 6px; }
.texture-picker-heading { position: sticky; top: 0; z-index: 1; padding: 6px 2px 3px; font-size: 11px; text-transform: uppercase; opacity: 0.8; background: var(--vscode-editorWidget-background, var(--vscode-editor-background, Canvas)); }
.texture-picker-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(64px, 1fr)); gap: 4px; }
.texture-picker-note { padding: 12px 4px; opacity: 0.7; }
button.texture-tile { position: relative; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 3px; min-width: 0; color: inherit; background: none; border: 1px solid transparent; border-radius: 3px; }
button.texture-tile:hover { background: var(--vscode-list-hoverBackground); }
button.texture-tile:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
button.texture-tile[aria-selected="true"] { border-color: var(--vscode-focusBorder); background: var(--vscode-list-activeSelectionBackground, rgba(55, 148, 255, 0.3)); }
button.texture-tile.current::after { content: '●'; position: absolute; top: 2px; left: 4px; font-size: 9px; color: var(--vscode-focusBorder); }
.texture-tile-image, .texture-tile-missing { display: block; width: 56px; height: 56px; background: #000; object-fit: contain; }
.texture-tile-missing { display: flex; align-items: center; justify-content: center; opacity: 0.5; }
.texture-tile-name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; }
.texture-tile-uses { position: absolute; top: 2px; right: 3px; padding: 0 4px; border-radius: 6px; font-size: 9px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
.hover-preview { position: fixed; z-index: 50; padding: 6px; pointer-events: none; background: var(--vscode-editorHoverWidget-background, Canvas); color: var(--vscode-editorHoverWidget-foreground, inherit); border: 1px solid var(--vscode-editorHoverWidget-border, var(--vscode-panel-border)); box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36)); }
.hover-preview-picture { width: 128px; height: 128px; display: flex; align-items: center; justify-content: center; background: #000; }
.hover-preview-picture img, .hover-preview-picture span { width: 128px; height: 128px; }
.hover-preview-caption { max-width: 160px; margin-top: 4px; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.fx-body > .fx-inspector, .fx-body > .texture-creator { grid-column: -2; grid-row: 1; }
.texture-creator { z-index: 3; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; padding: 0 10px 10px; border-left: 1px solid var(--vscode-panel-border); background: var(--vscode-sideBar-background, var(--vscode-editor-background, Canvas)); }
.creator-head { position: sticky; top: 0; z-index: 1; display: flex; align-items: baseline; gap: 6px; padding: 8px 0 6px; background: inherit; border-bottom: 1px solid var(--vscode-panel-border); }
.creator-title { font-weight: 600; }
.creator-system { flex: 1; min-width: 0; font-size: 11px; opacity: 0.7; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button.creator-close { padding: 0 6px; border: none; background: none; color: inherit; }
.creator-canvas { align-self: center; width: 128px; height: 128px; image-rendering: auto; border: 1px solid var(--vscode-panel-border); background: repeating-conic-gradient(#666 0 25%, #999 0 50%) 0 0 / 16px 16px; }
.creator-canvas.on-black { background: #000; }
.creator-presets { display: flex; flex-wrap: wrap; gap: 4px; }
button.creator-preset { padding: 2px; line-height: 0; background: #000; border: 1px solid var(--vscode-panel-border); border-radius: 3px; }
button.creator-preset[aria-pressed="true"] { border-color: var(--vscode-focusBorder); box-shadow: 0 0 0 1px var(--vscode-focusBorder); }
.creator-parameters { display: flex; flex-direction: column; gap: 2px; }
.creator-row { display: grid; grid-template-columns: 84px minmax(0, 1fr) auto; align-items: center; gap: 6px; min-height: 22px; font-size: 12px; }
.creator-row input[type=range] { width: 100%; min-width: 0; }
.creator-row input[type=number] { width: 4.5em; }
.creator-row input[type=text] { min-width: 0; }
.creator-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.creator-value { min-width: 2.6em; font: 11px var(--vscode-editor-font-family); opacity: 0.8; text-align: right; }
.creator-look { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.creator-check { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; }
.creator-flipbook > summary { display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 12px; padding: 2px 0; }
.creator-foot { display: flex; align-items: center; gap: 6px; }
.creator-problem { flex: 1; font-size: 11px; color: var(--vscode-errorForeground); }
button.creator-save { margin-left: auto; color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
button.creator-save:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
`;
