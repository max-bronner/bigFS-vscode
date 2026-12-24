import { renderWebviewPage } from '../../platform/webview/webviewPage';

const FX_EDITOR_STYLE = `
html, body { height: 100%; margin: 0; overflow: hidden; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); background: var(--vscode-editor-background); }
button, select, input { font: inherit; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
button { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); padding: 2px 8px; cursor: pointer; border-radius: 2px; }
button:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
button:disabled { opacity: 0.5; cursor: default; }
input[type=number] { width: 4.5em; }
#app { display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto auto; height: 100%; }
.fx-toolbar { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border); background: var(--vscode-sideBar-background, var(--vscode-editor-background)); min-width: 0; flex-wrap: wrap; }
.fx-toolbar .spacer { flex: 1; }
.fx-modes { display: inline-flex; border: 1px solid var(--vscode-panel-border); border-radius: 3px; overflow: hidden; }
.fx-modes button { border: none; border-radius: 0; background: none; color: inherit; padding: 2px 10px; }
.fx-modes button[aria-pressed="true"] { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
.fx-modes button:disabled { opacity: 0.55; }
.fx-unsaved { font-size: 11px; color: var(--vscode-gitDecoration-modifiedResourceForeground, #e2c08d); }
.fx-save.has-changes { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
.fx-body { display: grid; grid-template-columns: min(var(--structure-width, 280px), 30vw) 4px minmax(120px, 1fr) min(340px, 40vw); min-height: 0; }
#app > .fx-columns { display: flex; min-height: 0; position: relative; }
.fx-columns > .fx-body { flex: 1; min-width: 0; }
.fx-explorer { display: flex; flex-direction: column; width: min(240px, 22vw); flex: none; min-height: 0; border-right: 1px solid var(--vscode-panel-border); background: var(--vscode-sideBar-background, var(--vscode-editor-background)); }
.fx-explorer[hidden] { display: none; }
/* The explorer takes its room from the other columns, which give way in a narrow panel */
.fx-explorer:not([hidden]) ~ .fx-body:not(.nodes) { grid-template-columns: min(var(--structure-width, 260px), 22vw) 4px minmax(60px, 1fr) min(320px, 30vw); }
.explorer-head { display: flex; gap: 2px; padding: 4px; }
.explorer-filter { flex: 1; min-width: 0; }
.explorer-scope { margin: 0 4px 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.explorer-list { flex: 1; overflow: auto; min-height: 0; }
.explorer-space { position: relative; }
.explorer-row { position: absolute; left: 0; right: 0; box-sizing: border-box; display: flex; align-items: center; gap: 4px; height: 20px; cursor: pointer; white-space: nowrap; user-select: none; }
.explorer-row:hover { background: var(--vscode-list-hoverBackground, rgba(128, 128, 128, 0.12)); }
.explorer-row.selected { background: var(--vscode-list-inactiveSelectionBackground, rgba(128, 128, 128, 0.25)); }
.explorer-row.missing { opacity: 0.55; font-style: italic; }
.explorer-menu { position: fixed; z-index: 40; display: flex; flex-direction: column; padding: 4px 0; background: var(--vscode-menu-background, var(--vscode-editorWidget-background)); border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); box-shadow: 0 2px 8px var(--vscode-widget-shadow); }
.explorer-menu[hidden] { display: none; }
.explorer-menu button { border: none; background: none; color: inherit; text-align: left; padding: 3px 14px; border-radius: 0; }
.explorer-menu button:hover, .explorer-menu button:focus { background: var(--vscode-list-hoverBackground); outline: none; }
.fx-splitter { cursor: col-resize; background: var(--vscode-panel-border); opacity: 0.4; }
.fx-splitter:hover, .fx-splitter.dragging { opacity: 1; background: var(--vscode-focusBorder); }
.fx-structure { overflow: auto; min-height: 0; border-right: 1px solid var(--vscode-panel-border); }
.fx-preview { position: relative; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.fx-preview > .viewer { flex: 1; min-height: 0; }
.fx-preview .viewer-side, .fx-preview .viewer-settings-button { display: none !important; }
.fx-preview .viewer-bar:not(.viewer-settings) { display: none; }
.fx-preview canvas { cursor: grab; }
.fx-hud { position: absolute; left: 8px; bottom: 6px; font: 11px var(--vscode-editor-font-family); color: #ddd; text-shadow: 0 1px 2px #000; pointer-events: none; white-space: pre; }
.fx-handles { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.fx-shapes { position: absolute; left: 6px; top: 4px; max-width: 60%; max-height: calc(100% - 40px); display: flex; flex-direction: column; gap: 2px; align-items: flex-start; font-size: 11px; color: #ddd; text-shadow: 0 1px 2px #000; }
.fx-body.preview-corner .fx-shapes { left: 30px; }
.fx-shapes label { display: inline-flex; align-items: center; gap: 4px; }
.fx-shape-legend { display: flex; flex-direction: column; align-items: flex-start; overflow-y: auto; min-height: 0; max-width: 100%; }
.fx-shape-row { display: inline-flex; align-items: center; gap: 4px; border: 1px solid transparent; background: rgba(0, 0, 0, 0.35); color: inherit; font: inherit; padding: 0 4px; cursor: pointer; max-width: 100%; white-space: nowrap; overflow: hidden; flex: none; }
.fx-shape-row[aria-pressed=true] { border-color: #40d9ff; }
.fx-shape-swatch { width: 8px; height: 8px; flex: none; }
.fx-inspector { overflow-y: auto; overflow-x: hidden; min-height: 0; border-left: 1px solid var(--vscode-panel-border); background: var(--vscode-sideBar-background, var(--vscode-editor-background)); padding: 0 0 12px; }
.fx-status { padding: 3px 8px; font-size: 12px; border-top: 1px solid var(--vscode-panel-border); min-height: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fx-status.error { color: var(--vscode-errorForeground); }
.fx-transport { display: inline-flex; align-items: center; gap: 4px; }
.fx-transport .viewer-group { display: inline-flex; gap: 2px; }
.fx-transport input[type=range] { width: 120px; }
.fx-time { font: 11px var(--vscode-editor-font-family); min-width: 4.5em; text-align: right; }

.outline { padding: 4px 0; outline: none; }
.outline-row { display: flex; align-items: center; gap: 4px; height: 22px; padding-right: 6px; cursor: default; white-space: nowrap; user-select: none; position: relative; }
.outline-row:hover { background: var(--vscode-list-hoverBackground, rgba(128, 128, 128, 0.12)); }
.outline-row.selected { color: var(--vscode-list-activeSelectionForeground, inherit); background: var(--vscode-list-activeSelectionBackground, rgba(55, 148, 255, 0.3)); }
.outline:not(:focus-within) .outline-row.selected { color: inherit; background: var(--vscode-list-inactiveSelectionBackground, rgba(128, 128, 128, 0.25)); }
.outline-row.drop-before::before, .outline-row.drop-after::after { content: ''; position: absolute; left: 0; right: 0; height: 2px; background: var(--vscode-focusBorder); }
.outline-row.drop-before::before { top: 0; }
.outline-row.drop-after::after { bottom: 0; }
.outline-row.dragging { opacity: 0.4; }
.outline-twisty { width: 14px; flex: none; text-align: center; opacity: 0.8; font-size: 10px; }
.outline-icon { width: 16px; flex: none; text-align: center; }
.outline-label { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.outline-detail { font-size: 11px; opacity: 0.65; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.outline-relation { font-size: 10px; padding: 0 4px; border-radius: 6px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); flex: none; }
.outline-row.link .outline-label { font-style: italic; color: var(--vscode-textLink-foreground); }
.outline-lock { flex: none; font-size: 11px; opacity: 0.7; }
.outline-actions { margin-left: auto; display: none; gap: 2px; flex: none; }
.outline-row:hover .outline-actions, .outline-row.selected .outline-actions { display: inline-flex; }
.outline-actions button { padding: 0 4px; border: none; background: none; color: inherit; opacity: 0.8; }
.outline-actions button.outline-remove { margin-left: 16px; }
.outline-actions button:hover { opacity: 1; background: var(--vscode-toolbar-hoverBackground); }
.outline-empty { padding: 12px; }
.outline-empty > div { opacity: 0.7; margin-bottom: 8px; }
.outline-actions.is-set { display: inline-flex; }
.outline-actions button.outline-mute, .outline-actions button.outline-solo { font-size: 10px; min-width: 16px; }
.outline-actions button.outline-mute[aria-pressed=true], .outline-actions button.outline-solo[aria-pressed=true] { opacity: 1; background: var(--vscode-inputOption-activeBackground, var(--vscode-toolbar-hoverBackground)); }
.outline-actions button.outline-more { margin-left: 8px; }
.outline-menu { position: fixed; z-index: 50; min-width: 150px; padding: 4px 0; display: flex; flex-direction: column; background: var(--vscode-menu-background, var(--vscode-editorWidget-background, #252526)); color: var(--vscode-menu-foreground, var(--vscode-foreground, #ccc)); border: 1px solid var(--vscode-menu-border, var(--vscode-panel-border)); box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36)); }
.gallery { position: absolute; z-index: 30; top: 0; bottom: 0; left: 0; min-width: 320px; display: flex; flex-direction: column; box-sizing: border-box; border-right: 1px solid var(--vscode-panel-border); background: var(--vscode-editor-background); }
.gallery[hidden] { display: none; }
.gallery-head { display: flex; align-items: center; gap: 8px; padding: 6px 8px; flex-wrap: wrap; border-bottom: 1px solid var(--vscode-panel-border); }
.gallery-title { font-weight: 600; }
.gallery-tabs { display: flex; gap: 2px; flex: 1; }
.gallery-tabs button { border: none; background: none; color: inherit; padding: 2px 8px; border-bottom: 2px solid transparent; border-radius: 0; }
.gallery-tabs button[aria-selected=true] { border-bottom-color: var(--vscode-focusBorder, #3794ff); }
.gallery-close { border: none; background: none; color: inherit; font-size: 16px; }
.gallery-content { flex: 1; min-height: 0; overflow: auto; padding: 4px 8px 8px; }
.gallery-content .add-heading { padding: 6px 0 4px; font-size: 11px; opacity: 0.7; text-transform: uppercase; }
.gallery-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 6px; }
.gallery-card { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; text-align: left; padding: 6px 8px; min-height: 58px; border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); border-radius: 4px; background: var(--vscode-editorWidget-background, transparent); color: inherit; }
.gallery-card:hover, .gallery-row:hover { background: var(--vscode-list-hoverBackground); }
.gallery-card[aria-selected=true], .gallery-row[aria-selected=true] { border-color: var(--vscode-focusBorder, #3794ff); background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground, inherit); }
.gallery-card-label { font-weight: 600; }
.gallery-card-detail { font-size: 11px; opacity: 0.75; }
.gallery-advanced { margin-top: 10px; }
.gallery-advanced > * + * { margin: 6px 12px 0 0; }
.gallery-check { display: block; margin: 6px 0; }
.gallery-filter { width: 100%; box-sizing: border-box; }
.gallery-bar { display: flex; gap: 6px; padding: 4px 0; position: sticky; top: -4px; background: var(--vscode-editor-background); }
.gallery-search { flex: 1; min-width: 0; }
.gallery-row { display: flex; gap: 6px; width: 100%; text-align: left; border: 1px solid transparent; border-radius: 0; background: none; color: inherit; padding: 1px 6px; }
.gallery-note { padding: 6px 0; opacity: 0.7; }
.gallery-foot { display: flex; gap: 8px; padding: 8px; border-top: 1px solid var(--vscode-panel-border); }
.gallery-name { flex: 1; min-width: 0; }
.layer-menu .layer-filter { margin: 2px 10px 4px; }
.layer-menu .layer-copies { max-height: 220px; overflow: auto; flex: none; }
.inspector-name { display: block; width: 100%; box-sizing: border-box; margin-top: 4px; }
.nodes-coming { padding: 16px; opacity: 0.75; }

.inspector-head { position: sticky; top: 0; z-index: 2; padding: 8px 10px 6px; background: inherit; border-bottom: 1px solid var(--vscode-panel-border); }
.inspector-title { font-weight: 600; overflow-wrap: anywhere; }
.inspector-source { font-size: 11px; opacity: 0.7; overflow-wrap: anywhere; }
.inspector-source a { color: var(--vscode-textLink-foreground); cursor: pointer; }
.inspector-badge { display: inline-block; margin-top: 4px; padding: 1px 6px; border-radius: 8px; font-size: 11px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
.inspector-actions { display: flex; gap: 4px; margin-top: 6px; flex-wrap: wrap; }
.section { border-bottom: 1px solid var(--vscode-panel-border); }
.section > summary { display: flex; align-items: center; gap: 6px; padding: 5px 10px; cursor: pointer; font-weight: 600; list-style: none; }
.section > summary::before { content: '▸'; font-size: 10px; opacity: 0.8; }
.section[open] > summary::before { content: '▾'; }
.section > summary .section-kind { font-weight: normal; margin-left: auto; }
.section > summary .section-remove { margin-left: auto; opacity: 0; pointer-events: none; }
.section > summary .section-kind ~ .section-remove { margin-left: 28px; }
.section > summary:hover .section-remove, .section > summary:focus-within .section-remove { opacity: 0.8; pointer-events: auto; }
.section-body { padding: 2px 10px 8px; }
.section.focused > summary { color: var(--vscode-textLink-activeForeground, var(--vscode-focusBorder)); }
.more-fields > summary { cursor: pointer; font-size: 11px; opacity: 0.75; padding: 4px 0; }
/* The reset sits in a column of its own, well clear of the value, and takes the pointer only while it shows */
.field-row { display: grid; grid-template-columns: 108px minmax(0, 1fr) 34px; gap: 6px; align-items: center; min-height: 24px; }
.field-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.field-row.unwritten .field-name, .field-row.unwritten .field-value { opacity: 0.55; }
.field-row.unwritten:hover .field-name, .field-row.unwritten:focus-within .field-name, .field-row.unwritten:focus-within .field-value { opacity: 1; }
.field-value { display: flex; align-items: center; gap: 4px; min-width: 0; }
.field-value input[type=range] { flex: 1; min-width: 40px; }
.field-value input[type=text] { flex: 1; min-width: 0; }
.field-value input[type=number] { flex: 0 1 4.5em; width: 0; min-width: 2.8em; }
.field-value select { min-width: 0; max-width: 100%; }
.field-value .axis { font-size: 10px; opacity: 0.7; }
.field-value .axis + input { width: 3.8em; }
.field-reset { justify-self: end; width: 18px; padding: 0; border: none; background: none; color: inherit; opacity: 0; pointer-events: none; font-size: 12px; }
.field-row:hover .field-reset:not(:disabled), .field-row:focus-within .field-reset:not(:disabled) { opacity: 0.8; pointer-events: auto; }
.field-reset:disabled { visibility: hidden; }
.texture-thumb { width: 28px; height: 28px; flex: none; border: 1px solid var(--vscode-panel-border); background: repeating-conic-gradient(#666 0 25%, #999 0 50%) 0 0 / 8px 8px; object-fit: contain; }
.name-picker { position: relative; flex: 1; min-width: 0; display: flex; }
.name-picker input { flex: 1; min-width: 0; }
.name-list { position: absolute; z-index: 30; top: 100%; left: 0; right: 0; max-height: 220px; overflow: auto; background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); box-shadow: 0 2px 8px var(--vscode-widget-shadow); }
.name-list div { padding: 2px 6px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.name-list div[aria-selected="true"], .name-list div:hover { background: var(--vscode-list-hoverBackground); }
.reference-go { padding: 0 4px; }
.key-editor { margin: 4px 0 8px; }
.key-editor canvas { display: block; width: 100%; touch-action: none; cursor: pointer; border-radius: 2px; }
.key-tools { display: flex; align-items: center; gap: 4px; margin-top: 4px; flex-wrap: wrap; font-size: 12px; }
.key-tools .muted { opacity: 0.7; }
.key-tools .key-remove { order: 1; margin-left: auto; }
.inspector-empty { padding: 16px 10px; opacity: 0.7; }
.inspector-notes { padding: 6px 10px; font-size: 11px; opacity: 0.75; }

.fx-timeline { border-top: 1px solid var(--vscode-panel-border); max-height: 34vh; overflow: auto; }
.fx-timeline-head { display: flex; align-items: center; gap: 8px; padding: 2px 8px; font-size: 11px; }
.fx-timeline-head [hidden], .fx-timeline canvas[hidden] { display: none; }
.fx-timeline-head .title { font-weight: 600; text-transform: uppercase; opacity: 0.75; }
.fx-timeline canvas { display: block; width: 100%; touch-action: none; }
.option-menu-row label { display: flex; align-items: center; gap: 6px; }
.add-menu .option-menu-panel { min-width: 240px; max-height: 60vh; }
.add-menu .add-heading { padding: 4px 10px 2px; font-size: 11px; opacity: 0.7; text-transform: uppercase; }
.add-menu .add-item { display: block; width: 100%; text-align: left; border: none; background: none; color: inherit; padding: 3px 14px; border-radius: 0; }
.add-menu .add-item:hover, .add-menu .add-item:focus { background: var(--vscode-list-hoverBackground); outline: none; }
.add-menu .add-empty { padding: 4px 10px; opacity: 0.7; }
`;

export const renderFxEditorPage = (source: string, script: string, settingsBlock: string): string =>
  renderWebviewPage({
    allow: { img: 'data:', script: source },
    scriptFiles: [script],
    style: FX_EDITOR_STYLE,
    body: `${settingsBlock}<div id="app"></div>`,
  });
