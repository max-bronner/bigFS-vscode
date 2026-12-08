export const OBJECT_GRAPH_STYLE = `
html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; }
body {
  color: var(--vscode-foreground); background: var(--vscode-editor-background);
  font: var(--vscode-font-size, 13px) var(--vscode-font-family, sans-serif);
  --ns-saturation: 60%; --ns-lightness: 68%;
  --secondary-text: color-mix(in srgb, var(--vscode-foreground) 92%, var(--vscode-editorWidget-background, transparent));
}
body.vscode-light { --ns-saturation: 70%; --ns-lightness: 28%; }
body.vscode-high-contrast { --ns-saturation: 95%; --ns-lightness: 72%; }
body.vscode-high-contrast-light { --ns-saturation: 95%; --ns-lightness: 28%; }
#root { position: relative; display: flex; flex-direction: column; height: 100vh; }
button { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: none; border-radius: 2px; padding: 3px 9px; font: inherit; cursor: pointer; }
button:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
button:disabled { opacity: 0.4; cursor: default; }
button:focus-visible, input:focus-visible, select:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
input, select { color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); border-radius: 2px; font: inherit; padding: 2px 4px; }
.toolbar { display: flex; flex-wrap: nowrap; align-items: center; gap: 6px; padding: 6px 10px; border-bottom: 1px solid var(--vscode-panel-border, #8884); background: var(--vscode-sideBar-background, var(--vscode-editor-background)); overflow: hidden; }
.toolbar .heading { flex: 1 1 0; min-width: 0; text-align: right; font-weight: 600; font-size: 1.05em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.toolbar button { white-space: nowrap; flex: none; }
.toolbar .levels { display: flex; flex: none; }
.toolbar .levels button:first-child { border-radius: 2px 0 0 2px; }
.toolbar .levels button:last-child { border-radius: 0 2px 2px 0; }
.detail-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 3px 10px; border-bottom: 1px solid var(--vscode-panel-border, #8884); }
.detail-bar[hidden] { display: none; }
.breadcrumb { flex: 1 1 24em; min-width: 0; display: flex; align-items: center; gap: 2px; white-space: nowrap; overflow: hidden; font-size: 12px; }
.breadcrumb .crumb { flex: 0 1 auto; min-width: 2em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.breadcrumb button.crumb { background: none; padding: 1px 3px; color: var(--vscode-textLink-foreground); }
.breadcrumb button.crumb:hover:not(:disabled) { background: var(--vscode-toolbar-hoverBackground, #8883); }
.breadcrumb .crumb.current { font-weight: 600; flex-shrink: 0; max-width: 50%; }
.crumb-separator { flex: none; color: var(--secondary-text); padding: 0 1px; }
.search-bar { position: absolute; right: 16px; z-index: 11; display: flex; align-items: center; gap: 4px; padding: 4px 6px; border-radius: 4px; background: var(--vscode-editorWidget-background, #252526); border: 1px solid var(--vscode-widget-border, #8886); box-shadow: 0 2px 8px var(--vscode-widget-shadow, #0008); }
.search-bar[hidden] { display: none; }
.search-bar input { width: 220px; }
.search-bar button { padding: 1px 6px; background: none; }
.search-count { min-width: 5.5em; font-size: 12px; color: var(--secondary-text); font-variant-numeric: tabular-nums; }
.picker.view-menu { width: 190px; display: flex; flex-direction: column; gap: 6px; }
.view-menu label { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.picker.view-menu input { width: auto; margin: 0; }
.view-menu button { align-self: flex-start; margin-top: 2px; }
.toolbar .zoom { min-width: 3.2em; text-align: right; color: var(--secondary-text); font-variant-numeric: tabular-nums; }
.toolbar label { display: flex; align-items: center; gap: 3px; white-space: nowrap; }
.viewport {
  position: relative; flex: 1; overflow: hidden; outline: none; user-select: none;
  background-color: var(--vscode-editor-background);
  background-image: radial-gradient(circle, color-mix(in srgb, var(--vscode-foreground) 16%, transparent) 1px, transparent 1.3px);
}
.viewport:focus-visible { box-shadow: inset 0 0 0 1px var(--vscode-focusBorder); }
.viewport.panning { cursor: grabbing; }
.awaiting .world { pointer-events: none; opacity: 0.85; }
.awaiting .viewport { cursor: progress; }
.viewport.far { background-image: none; }
.world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.node, .port, .wire, .wire-end, .expand { --ns: hsl(var(--hue, 210) calc(var(--ns-saturation) * var(--chroma, 1)) var(--ns-lightness)); }
.family-icon { width: 11px; height: 11px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; vertical-align: -1px; }
svg.wires { position: absolute; left: 0; top: 0; width: 1px; height: 1px; overflow: visible; z-index: 1; }
.wire { fill: none; stroke: var(--ns); stroke-width: 2; opacity: 0.9; pointer-events: none; }
.wire.module { stroke: color-mix(in srgb, var(--vscode-foreground) 55%, transparent); stroke-width: 1.75; opacity: 1; }
.wire.missing { stroke: var(--vscode-errorForeground, #f48771); stroke-dasharray: 5 4; }
.wire.selected { stroke: var(--vscode-focusBorder); stroke-width: 3.5; opacity: 1; }
.wire.draft { stroke-dasharray: 7 5; stroke-width: 2.5; opacity: 1; pointer-events: none; }
.wire-probe { fill: none; stroke: #000; visibility: hidden; pointer-events: none; }
.wire-end { fill: var(--ns); stroke: var(--vscode-editorWidget-background, #252526); stroke-width: 2; cursor: grab; opacity: 0; }
.wire-end.selected { opacity: 0.6; }
.wire-end:hover, .wire-end:focus { opacity: 1; }
.wiring .wire:not(.draft) { opacity: 0.2; }
.world.linking .wire:not(.linked):not(.selected):not(.draft) { opacity: 0.2; }
.wire.linked { opacity: 1; stroke-width: 2.75; }
.wire.module.linked { stroke: color-mix(in srgb, var(--vscode-foreground) 80%, transparent); stroke-width: 2.25; }
.node {
  position: absolute; left: 0; top: 0; z-index: 2; box-sizing: border-box; border-radius: 8px; outline: none;
  background: var(--vscode-editorWidget-background, #252526);
  border: 1px solid var(--vscode-widget-border, color-mix(in srgb, var(--vscode-foreground) 22%, transparent));
  box-shadow: 0 2px 10px var(--vscode-widget-shadow, #0006);
  transition: opacity 0.12s, box-shadow 0.12s;
}
.node::before { content: ''; position: absolute; left: -1px; right: -1px; top: -1px; height: 4px; border-radius: 8px 8px 0 0; background: var(--ns); }
.node.module::before { background: color-mix(in srgb, var(--vscode-foreground) 35%, transparent); }
.node.object { border: 2px solid var(--ns); }
.node.missing { border: 1.5px dashed var(--vscode-errorForeground, #f48771); background: color-mix(in srgb, var(--vscode-errorForeground, #f48771) 10%, var(--vscode-editorWidget-background, #252526)); }
.node.missing::before { display: none; }
.node.missing .kind-icon { color: var(--vscode-errorForeground, #f48771); }
.node.selected { outline: 1px solid color-mix(in srgb, var(--vscode-focusBorder, #0078d4) 75%, transparent); outline-offset: 3px; }
.node:focus-visible { outline: 2px solid var(--vscode-focusBorder, #0078d4); outline-offset: 3px; }
.node.incompatible { opacity: 0.3; }
.node.compatible { box-shadow: 0 0 0 2px color-mix(in srgb, var(--ns) 55%, transparent), 0 2px 10px var(--vscode-widget-shadow, #0006); }
.node.drop-target { box-shadow: 0 0 0 4px var(--ns); }
.node.pulse { animation: pulse 0.6s ease-out 2; }
@keyframes pulse { from { box-shadow: 0 0 0 0 var(--ns); } to { box-shadow: 0 0 0 14px transparent; } }
@media (prefers-reduced-motion: reduce) { .node.pulse { animation: none; outline: 2px solid var(--ns); } }
body.vscode-high-contrast .node, body.vscode-high-contrast-light .node { border-color: var(--vscode-contrastBorder); box-shadow: none; }
.header { position: absolute; left: 0; right: 0; top: 0; padding: 6px 6px 0 8px; box-sizing: border-box; cursor: grab; }
.title-line { display: flex; align-items: flex-start; gap: 5px; }
.kind-icon { flex: none; display: flex; align-items: center; height: 17px; color: var(--ns); }
.node.module .kind-icon { color: var(--secondary-text); }
.header .title { flex: 1; min-width: 0; font-weight: 600; line-height: 17px; overflow-wrap: anywhere; }
.header button.tool { flex: none; width: 22px; height: 17px; padding: 0; line-height: 17px; font-size: 11px; background: none; color: var(--vscode-icon-foreground, var(--vscode-foreground)); opacity: 0.75; }
.header button.tool:hover:not(:disabled), .header button.tool:focus-visible { opacity: 1; background: var(--vscode-toolbar-hoverBackground, #8883); }
.header button.tool.lock { font-size: 10px; }
.order { flex: none; width: 22px; text-align: center; font-size: 10px; font-variant-numeric: tabular-nums; line-height: 15px; margin-top: 1px; border-radius: 8px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
.place { font-size: 11px; line-height: 15px; color: var(--secondary-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 2px 0 0 16px; font-family: var(--vscode-editor-font-family, monospace); }
.summary { position: absolute; left: 0; right: 0; padding: 0 10px 0 24px; box-sizing: border-box; font-size: 12px; line-height: 20px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; border-bottom: 1px solid color-mix(in srgb, var(--vscode-foreground) 10%, transparent); }
.node .row { position: absolute; left: 0; right: 0; height: 22px; display: flex; align-items: center; gap: 6px; padding: 0 0 0 10px; box-sizing: border-box; }
.node .row .keyword { flex: 0 1 auto; min-width: 3em; max-width: 45%; font-size: 11px; color: var(--secondary-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.node .row .muted { flex: 1; font-size: 11px; white-space: nowrap; }
.row.flash { animation: flash 1.5s ease-out; }
@keyframes flash { from { background: color-mix(in srgb, var(--vscode-editor-findMatchHighlightBackground, #ea5c0055) 100%, transparent); } to { background: transparent; } }
@media (prefers-reduced-motion: reduce) { .row.flash { animation: none; background: var(--vscode-editor-findMatchHighlightBackground, #ea5c0055); } }
.status button.link { line-height: inherit; font-size: inherit; }
.port.out { margin-left: auto; margin-right: -7px; min-width: 0; height: 22px; display: flex; align-items: center; gap: 4px; padding: 0 0 0 4px; background: none; color: var(--ns); cursor: crosshair; border-radius: 3px; }
.port.out.file { cursor: pointer; }
.port.out:hover:not(:disabled) { background: none; }
.port.out:hover .port-name { text-decoration: underline; }
.port.out .port-name { color: var(--vscode-foreground); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.port .dot, .port.in, .port.slot-port, .port.anchor-port { flex: none; width: 12px; height: 12px; border-radius: 50%; box-sizing: border-box; background: var(--ns); border: 2px solid var(--vscode-editorWidget-background, #252526); }
.port.in { position: absolute; left: -7px; }
.node.module .port.in, .port.slot-port { background: color-mix(in srgb, var(--vscode-foreground) 55%, transparent); }
.port.slot-port, .port.anchor-port { margin-left: auto; margin-right: -7px; }
.port.out.locked { cursor: not-allowed; }
.port.out.locked .dot { background: var(--vscode-editorWidget-background, #252526); border-color: var(--ns); }
.port.out:focus-visible, .header button.tool:focus-visible, button.expand:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 0; }
button.expand { position: absolute; right: -32px; width: 18px; height: 18px; margin-top: 2px; padding: 0; line-height: 16px; border-radius: 50%; font-weight: 700; color: var(--ns); background: var(--vscode-editorWidget-background, #252526); border: 1px dashed var(--ns); }
.node.file .place { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row.footer button.link, button.link { background: none; padding: 0; color: var(--vscode-textLink-foreground); font-size: 12px; text-align: left; }
.muted { color: var(--secondary-text); }
.inspector { position: absolute; top: 0; right: 0; bottom: 0; z-index: 5; display: flex; box-sizing: border-box; user-select: text; cursor: auto; background: var(--vscode-sideBar-background, var(--vscode-editorWidget-background, #252526)); border-left: 1px solid var(--vscode-panel-border, #8884); box-shadow: -2px 0 8px var(--vscode-widget-shadow, #0004); }
.inspector[hidden] { display: none; }
.inspector-resize { flex: none; width: 5px; margin-left: -3px; cursor: col-resize; outline: none; }
.inspector-resize:hover, .inspector-resize.dragging, .inspector-resize:focus-visible { background: var(--vscode-sash-hoverBorder, var(--vscode-focusBorder)); }
.inspector-content { flex: 1; min-width: 0; overflow-x: hidden; overflow-y: auto; padding: 0 12px 16px 10px; }
.inspector-header { position: sticky; top: 0; z-index: 1; padding: 10px 0 8px; background: inherit; background: var(--vscode-sideBar-background, var(--vscode-editorWidget-background, #252526)); border-bottom: 1px solid color-mix(in srgb, var(--vscode-foreground) 12%, transparent); --ns: hsl(var(--hue, 210) calc(var(--ns-saturation) * var(--chroma, 1)) var(--ns-lightness)); }
.inspector-title-line { display: flex; align-items: flex-start; gap: 6px; }
.inspector-title { flex: 1; min-width: 0; margin: 0; font-size: 1.1em; line-height: 20px; overflow-wrap: anywhere; }
.inspector-header .kind-icon { height: 20px; }
.inspector button.tool { flex: none; background: none; padding: 0 6px; color: var(--vscode-icon-foreground, var(--vscode-foreground)); }
.inspector button.tool:hover:not(:disabled) { background: var(--vscode-toolbar-hoverBackground, #8883); }
.inspector-kind, .inspector-place { font-size: 12px; color: var(--secondary-text); margin-top: 3px; padding-left: 17px; overflow-wrap: anywhere; }
.inspector-place button.link { font-size: 12px; margin-left: 4px; }
.inspector-summary { margin-top: 4px; padding-left: 17px; font-variant-numeric: tabular-nums; }
.inspector-note { margin: 8px 0 0; font-size: 12px; }
.inspector-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 8px 0 4px; }
.inspector-fields { margin-top: 8px; }
.inspector .row.field { display: grid; grid-template-columns: minmax(7em, 42%) minmax(0, 1fr) auto; gap: 2px 8px; align-items: baseline; padding: 3px 2px; border-radius: 3px; }
.inspector .row.field:hover { background: color-mix(in srgb, var(--vscode-foreground) 5%, transparent); }
.inspector .field-name { min-width: 0; display: flex; flex-direction: column; }
.inspector .field-keyword { font-size: 12px; overflow-wrap: anywhere; }
.inspector .field-description { font-size: 11px; color: var(--secondary-text); line-height: 14px; }
.inspector .field-value { min-width: 0; display: flex; align-items: baseline; gap: 2px 6px; }
.inspector .field-value > * { flex: none; }
.inspector .field-value > .value-shown, .inspector .field-value > .value-editor { flex: 0 1 auto; min-width: 0; }
.inspector .field-value .value-shown:not(.value-long) .value-number { flex: 0 1 auto; min-width: 2em; overflow: hidden; text-overflow: ellipsis; }
.inspector .field-family { color: var(--ns); align-self: center; --ns: hsl(var(--hue, 210) calc(var(--ns-saturation) * var(--chroma, 1)) var(--ns-lightness)); }
.inspector .row.field button.remove { visibility: hidden; background: none; padding: 0 4px; color: var(--vscode-icon-foreground, var(--vscode-foreground)); }
.inspector .row.field:hover button.remove, .inspector .row.field button.remove:focus-visible { visibility: visible; }
.inspector .row.field.inherited .field-keyword { font-style: italic; }
.inspector-section { margin: 6px 0 2px; padding-left: 8px; border-left: 2px solid color-mix(in srgb, var(--vscode-foreground) 14%, transparent); }
.inspector-section > summary { display: flex; align-items: center; gap: 6px; padding: 3px 2px; cursor: pointer; font-weight: 600; font-size: 12px; border-radius: 3px; }
.inspector-section > summary:hover { background: color-mix(in srgb, var(--vscode-foreground) 6%, transparent); }
.inspector-section > summary:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
.inspector-section > summary .section-label { overflow-wrap: anywhere; }
.inspector-section > summary .muted { flex: 1; font-weight: normal; font-size: 11px; }
.inspector .warning { color: var(--vscode-editorWarning-foreground, #cca700); font-size: 12px; margin: 4px 0; }
.picker-hint { margin-top: 6px; font-size: 11px; }
.menu-hint { font-size: 11px; margin: -2px 0 2px 2px; max-width: 280px; }
.key-menu { width: 360px; outline: none; }
.key-actions { justify-content: flex-end; margin-top: 8px; }
.key-menu .picker-title { margin-top: 8px; }
.key-menu .picker-title:first-child { margin-top: 0; }
.key-menu .key-list { max-height: none; overflow: visible; list-style: none; margin: 0; padding: 0; font-size: 12px; line-height: 20px; }
.key-menu .key-list li { white-space: normal; overflow: visible; cursor: default; font-family: var(--vscode-font-family, sans-serif); padding: 0 2px; }
.key-swatch { display: inline-block; width: 14px; margin-right: 6px; color: var(--ns); vertical-align: -1px; }
.key-swatch { --ns: hsl(var(--hue, 210) calc(var(--ns-saturation) * var(--chroma, 1)) var(--ns-lightness)); }
kbd { font-family: var(--vscode-editor-font-family, monospace); font-size: 11px; padding: 0 4px; border-radius: 3px; border: 1px solid color-mix(in srgb, var(--vscode-foreground) 35%, transparent); }
.toolbar[inert] { opacity: 0.5; }
.empty-state { position: absolute; left: 0; right: 0; top: 30%; text-align: center; padding: 0 24px; font-size: 1.1em; }
.overview-empty .overview-text { color: var(--secondary-text); }
.picker { position: absolute; z-index: 10; width: 300px; box-sizing: border-box; overflow-y: auto; padding: 8px; border-radius: 6px; background: var(--vscode-quickInput-background, var(--vscode-editorWidget-background, #252526)); color: var(--vscode-quickInput-foreground, var(--vscode-foreground)); border: 1px solid var(--vscode-widget-border, #8886); box-shadow: 0 6px 20px var(--vscode-widget-shadow, #0008); }
.picker-title { font-weight: 600; font-size: 12px; margin-bottom: 6px; }
.picker input { width: 100%; box-sizing: border-box; }
.picker ul { list-style: none; margin: 6px 0 0; padding: 0; max-height: 240px; overflow-y: auto; overflow-x: hidden; }
.picker li { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.picker li { padding: 2px 6px; border-radius: 3px; cursor: pointer; font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; line-height: 20px; }
.picker li[aria-selected=true] { background: var(--vscode-quickInputList-focusBackground, var(--vscode-list-activeSelectionBackground)); color: var(--vscode-quickInputList-focusForeground, var(--vscode-list-activeSelectionForeground)); }
.picker li.muted { cursor: default; }
.picker li .tag { margin-left: 6px; font-size: 11px; padding: 0 4px; border-radius: 3px; border: 1px solid currentColor; font-family: var(--vscode-font-family, sans-serif); }
.picker li.current { font-weight: 700; }
.picker li .tag.current { opacity: 1; color: var(--vscode-focusBorder); }
.menu-row { display: flex; gap: 6px; }
.menu-column { display: flex; flex-direction: column; gap: 4px; }
.menu-column button { text-align: left; }
button.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
button.primary:hover { background: var(--vscode-button-hoverBackground); }
.field-menu { width: 380px; }
.field-menu > input { margin-bottom: 2px; }
.field-menu ul { max-height: 220px; }
.field-menu li { display: flex; gap: 8px; align-items: baseline; }
.field-menu .field-name { flex: none; }
.field-menu .field-description { flex: 1; min-width: 0; font-family: var(--vscode-font-family, sans-serif); color: var(--secondary-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.field-problem { margin-top: 6px; font-size: 12px; color: var(--vscode-errorForeground, #f48771); }
.field-problem:empty { display: none; }
.field-chosen { font-size: 12px; margin: 6px 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
button.danger { border: 1px solid var(--vscode-errorForeground, #c33); padding: 2px 8px; }
.menu-row input { flex: 1; min-width: 0; }
.minimap { position: absolute; right: 12px; bottom: 12px; width: min(180px, 28%); height: min(120px, 22%); border-radius: 4px; cursor: pointer; background: color-mix(in srgb, var(--vscode-editorWidget-background, #252526) 88%, transparent); border: 1px solid var(--vscode-widget-border, #8885); }
.box-select { position: absolute; border: 1px solid var(--vscode-focusBorder); background: color-mix(in srgb, var(--vscode-focusBorder) 14%, transparent); pointer-events: none; }
.toolbar button.level[aria-pressed=true], .concept-chips button[aria-pressed=true] { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
.concept-chips { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 4px; flex: 0 1 auto; }
.chips-label { font-size: 12px; margin-right: 2px; }
.concept-chips button { border-radius: 10px; padding: 1px 9px; font-size: 12px; }
.overview-level .zoom.plane-only, .object-gone .zoom.plane-only { opacity: 0.4; }
@media (max-width: 480px) { .minimap { display: none; } }
.overview-host { flex: 1; overflow: auto; padding: 14px; }
.overview { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); align-items: start; gap: 12px; }
.overview-card { border: 1px solid var(--vscode-widget-border, #8885); border-radius: 6px; padding: 8px 10px 10px; background: var(--vscode-editorWidget-background, #252526); display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.overview-header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; justify-content: space-between; }
.overview-heading { display: flex; align-items: baseline; gap: 6px; flex: 1 0 auto; }
.overview-title { font-weight: 600; font-size: 1.05em; }
.overview-open { background: none; padding: 0; font-size: 12px; color: var(--vscode-textLink-foreground); white-space: nowrap; }
.overview-open:hover:not(:disabled) { background: none; text-decoration: underline; }
.overview-lineage { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; margin-bottom: 10px; color: var(--secondary-text); }
.overview-tag { font-size: 11px; color: var(--secondary-text); border: 1px solid color-mix(in srgb, var(--secondary-text) 50%, transparent); border-radius: 6px; padding: 0 5px; white-space: nowrap; }
.overview-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 6px; min-width: 0; }
.overview-label { font-weight: 600; flex: 0 1 auto; max-width: 100%; }
.overview-label::after { content: ':'; }
.overview-link { background: none; padding: 0; color: inherit; font: inherit; text-align: left; border-radius: 0; cursor: pointer; }
.overview-link.overview-label { font-weight: 600; }
.overview-link:hover:not(:disabled), .overview-link:focus-visible { background: none; color: var(--vscode-textLink-foreground); text-decoration: underline; }
.overview-body { flex: 1 1 10em; min-width: 0; }
.overview-run { display: inline-flex; align-items: baseline; max-width: 100%; white-space: pre; vertical-align: baseline; }
.overview-run.overview-long { display: inline; white-space: normal; }
.value-shown { display: inline-flex; align-items: baseline; gap: 5px; min-width: 0; max-width: 100%; flex: 0 1 auto; background: none; padding: 0 1px; color: inherit; font: inherit; font-variant-numeric: tabular-nums; text-align: left; border-bottom: 1px dotted color-mix(in srgb, currentColor 50%, transparent); border-radius: 0; white-space: nowrap; }
.value-shown:hover:not(:disabled) { background: var(--vscode-toolbar-hoverBackground, #5a5d5e50); }
.value-number { flex: none; }
.value-macro { flex: 0 1 auto; min-width: 2em; overflow: hidden; text-overflow: ellipsis; font-size: 0.85em; color: var(--secondary-text); font-family: var(--vscode-editor-font-family, monospace); }
.value-locked { border-bottom-style: dashed; }
.value-shown.value-long { display: inline; white-space: normal; }
.value-shown.value-long .value-number { white-space: normal; }
.value-shown.value-long .value-macro { margin-left: 5px; }
.value-editor { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 4px 6px; max-width: 100%; }
.value-editor-field { max-width: 100%; box-sizing: border-box; }
.value-editor-where { font-size: 12px; color: var(--secondary-text); }
.value-editor-choice { font-size: 12px; padding: 1px 6px; }
.value-editor-refused { opacity: 0.7; }
.value-editor-refusal { font-size: 12px; color: var(--secondary-text); white-space: normal; }
.palette { width: 420px; }
.palette ul { max-height: 320px; }
.palette li { display: flex; flex-direction: column; padding: 3px 6px; cursor: pointer; white-space: normal; font-family: var(--vscode-font-family, sans-serif); }
.palette li.active { background: var(--vscode-list-activeSelectionBackground, #094771); color: var(--vscode-list-activeSelectionForeground, #fff); }
.palette li.palette-heading { cursor: default; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--secondary-text); padding-top: 6px; }
.palette-label { overflow-wrap: anywhere; }
.palette-detail { color: var(--secondary-text); font-size: 12px; overflow-wrap: anywhere; }
.frame { position: absolute; left: 0; top: 0; z-index: 0; border: 1px dashed color-mix(in srgb, var(--vscode-foreground) 35%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--vscode-foreground) 4%, transparent); box-sizing: border-box; pointer-events: none; }
.frame { --ns: hsl(var(--hue, 210) calc(var(--ns-saturation) * var(--chroma, 1)) var(--ns-lightness)); }
.frame.frame-ability, .frame.frame-weaponSet { border-color: var(--ns); }
.frame-bar { display: flex; align-items: center; gap: 4px; height: 26px; padding: 0 6px; cursor: grab; pointer-events: auto; font-weight: 600; font-size: 12px; white-space: nowrap; overflow: hidden; }
.frame-bar button { padding: 0 4px; background: none; }
.frame.closed { background: var(--vscode-editorWidget-background, #252526); border-style: solid; }
.status { padding: 4px 10px; font-size: 12px; min-height: 17px; border-top: 1px solid var(--vscode-panel-border, #8884); white-space: normal; max-height: 3.4em; overflow: hidden; }
.node.drop-refused { opacity: 0.55; box-shadow: 0 0 0 2px var(--vscode-errorForeground, #f48771); }
.wiring, .wiring * { cursor: crosshair; }
.wiring .node.drop-refused, .wiring .node.drop-refused * { cursor: not-allowed; }
.wire-hint { position: absolute; z-index: 12; max-width: 280px; padding: 3px 6px; border-radius: 4px; font-size: 12px; pointer-events: none; white-space: normal; background: var(--vscode-editorHoverWidget-background, #252526); color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground)); border: 1px solid var(--vscode-errorForeground, #f48771); }
.palette-badge { margin-left: 6px; font-size: 10px; padding: 0 4px; border-radius: 3px; border: 1px solid currentColor; text-transform: uppercase; letter-spacing: 0.04em; vertical-align: 1px; }
.choice-menu { width: auto; min-width: 200px; max-width: 320px; }
.picker.previewing { width: 640px; }
.picker-body { display: flex; gap: 8px; align-items: stretch; }
.picker-body ul { flex: 0 0 260px; }
.picker-preview { flex: 1; min-width: 0; margin: 6px 0 0; padding: 6px; max-height: 240px; overflow: auto; font-family: var(--vscode-editor-font-family, monospace); font-size: 11px; white-space: pre; border-radius: 4px; background: var(--vscode-textCodeBlock-background, #0002); }
.field-control { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 2px; max-width: 100%; }
.field-inputs { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; max-width: 100%; }
.field-error { color: var(--vscode-errorForeground, #f48771); font-size: 12px; white-space: normal; }
.field-control input[type="number"] { width: 7em; }
.field-control .field-slider { width: 8em; padding: 0; accent-color: var(--vscode-focusBorder, #007fd4); }
.field-control .field-unit, .field-control .field-axis { font-size: 12px; color: var(--secondary-text); }
.field-control .field-picker { width: 2.4em; height: 1.8em; padding: 0 1px; cursor: pointer; background: none; }
.field-control .field-channels { font-family: var(--vscode-editor-font-family, monospace); }
.field-coord input[type="number"], .field-coord input[type="text"] { width: 5em; }
.field-flags { width: 100%; }
.field-flags .field-search { width: 100%; box-sizing: border-box; }
.flag-list { display: flex; flex-direction: column; max-height: 11em; overflow-y: auto; width: 100%; box-sizing: border-box; border: 1px solid var(--vscode-input-border, var(--vscode-panel-border, #8884)); border-radius: 2px; padding: 2px 4px; }
.flag-choice { display: flex; align-items: center; gap: 6px; padding: 1px 0; cursor: pointer; font-size: 12px; font-family: var(--vscode-editor-font-family, monospace); }
.flag-choice[hidden] { display: none; }
.value-editor:has(.flag-list), .field-control:has(.flag-list) { display: flex; width: 100%; min-width: 16em; }
.field-flags .field-search { min-width: 12em; }
.flag-choice span { overflow-wrap: anywhere; }
.node .value-row, .node .value-label, .node .value-more { position: absolute; left: 0; right: 0; height: 22px; box-sizing: border-box; display: flex; align-items: center; gap: 6px; padding: 0 10px; }
.node .value-label { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--secondary-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.node .value-row .keyword { flex: 1 1 40%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.node .value-row .value-inline { display: inline-flex; align-items: center; gap: 4px; flex: 0 1 auto; min-width: 0; }
.node .value-row input[type="number"] { width: 6em; height: 18px; box-sizing: border-box; padding: 0 3px; }
.node .value-row input.invalid { outline: 1px solid var(--vscode-errorForeground, #f48771); }
.node .value-row select { max-width: 55%; height: 20px; padding: 0 2px; }
.node .value-row .value-open { display: inline-flex; align-items: center; gap: 5px; max-width: 60%; padding: 0 3px; background: none; color: inherit; font: inherit; border: none; border-bottom: 1px dotted color-mix(in srgb, currentColor 50%, transparent); border-radius: 0; cursor: pointer; }
.node .value-row .value-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.node .value-row .swatch { flex: none; width: 12px; height: 12px; border: 1px solid #8888; border-radius: 2px; }
.node .value-more .link { padding: 0; background: none; font-size: 12px; }
.node .tool.extend[aria-pressed="true"] { background: var(--vscode-toolbar-activeBackground, #63666650); }
.context-menu { width: 260px; padding: 4px; display: flex; flex-direction: column; }
.menu-item { display: flex; justify-content: space-between; align-items: center; gap: 12px; width: 100%; text-align: left; background: none; color: inherit; padding: 3px 8px; border-radius: 3px; }
.menu-item:hover, .menu-item:focus { background: var(--vscode-list-activeSelectionBackground, #094771); color: var(--vscode-list-activeSelectionForeground, #fff); outline: none; }
.menu-item[aria-disabled=true] { opacity: 0.5; cursor: default; }
.menu-item kbd { opacity: 0.8; }
.menu-separator { height: 1px; margin: 4px 2px; background: var(--vscode-menu-separatorBackground, var(--vscode-widget-border, #8886)); }
.rename-menu input { margin-bottom: 4px; }
.delete-menu .key-list { margin: 0 0 6px; }
.ownership-banner { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; padding: 4px 10px; font-size: 12px; border-bottom: 1px solid var(--vscode-panel-border, #8884); background: var(--vscode-editorInfo-background, color-mix(in srgb, var(--vscode-editorInfo-foreground, #3794ff) 12%, transparent)); }
.ownership-banner[hidden] { display: none; }
.ownership-text { overflow-wrap: anywhere; }
.ownership-banner button.link { font-weight: 600; }
.node.pinned { border-style: dashed; }
.copy-menu .picker-title { overflow-wrap: anywhere; }
`;
