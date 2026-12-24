export const NODES_STYLE = `
.fx-body.nodes { grid-template-columns: minmax(min(240px, 30vw), var(--nodes-width, 2fr)) 4px minmax(120px, 1fr) min(340px, 40vw); }
.fx-body.nodes.preview-corner { position: relative; grid-template-columns: minmax(0, 1fr) 0 min(340px, 40vw); }
.fx-body.nodes.preview-corner > .fx-splitter { visibility: hidden; }
.fx-body.nodes.preview-corner > .fx-inspector { grid-column: 3; grid-row: 1; }
.fx-body.nodes.preview-corner > .fx-preview { position: absolute; z-index: 6; top: 10px; right: calc(min(340px, 40vw) + 12px); width: min(var(--corner-width, 340px), calc((100% - min(340px, 40vw)) * 0.45)); height: min(var(--corner-height, 230px), 45%); border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); border-radius: 4px; overflow: hidden; box-shadow: 0 4px 14px var(--vscode-widget-shadow, #0008); background: var(--vscode-editor-background); }
/* In a narrow panel the plane's bar and the corner view would meet: the corner view drops below the bar */
@media (max-width: 800px) { .fx-body.nodes.preview-corner > .fx-preview { top: 48px; } }
.fx-dock { position: absolute; z-index: 7; left: 6px; top: 6px; padding: 0 6px; line-height: 18px; opacity: 0.85; }
.fx-dock:hover { opacity: 1; }
.fx-corner-grip { display: none; position: absolute; z-index: 7; left: 0; bottom: 0; width: 14px; height: 14px; cursor: nesw-resize; background: linear-gradient(45deg, transparent 0 40%, var(--vscode-foreground, #ccc) 40% 50%, transparent 50% 65%, var(--vscode-foreground, #ccc) 65% 75%, transparent 75%); opacity: 0.6; }
.fx-body.preview-corner .fx-corner-grip { display: block; }
.fx-corner-grip:hover { opacity: 1; }
.fx-structure[data-mode="nodes"] { overflow: hidden; }
.fx-structure[data-mode="nodes"] > .outline, .fx-structure:not([data-mode="nodes"]) > .fx-nodes { display: none; }
.fx-nodes { position: relative; height: 100%; display: flex; flex-direction: column; }
.fx-nodes .viewport { position: relative; flex: 1; overflow: hidden; outline: none; user-select: none; background-color: var(--vscode-editor-background); background-image: radial-gradient(circle, color-mix(in srgb, var(--vscode-foreground) 16%, transparent) 1px, transparent 1.3px); }
.fx-nodes .viewport:focus-visible { box-shadow: inset 0 0 0 1px var(--vscode-focusBorder, #3794ff); }
.fx-nodes .viewport.far { background-image: none; }
.fx-nodes .world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.fx-nodes svg.wires { position: absolute; left: 0; top: 0; width: 1px; height: 1px; overflow: visible; z-index: 1; pointer-events: none; }
.fx-wire { fill: none; stroke: hsl(var(--hue, 210) 55% 58%); stroke-width: 2; opacity: 0.9; }
.fx-wire.missing { stroke: var(--vscode-errorForeground, #f48771); stroke-dasharray: 5 4; }
.fx-wire.cutoff { stroke-dasharray: 5 4; opacity: 0.6; }
.fx-wire.selected { stroke: var(--vscode-focusBorder, #3794ff); stroke-width: 3.5; opacity: 1; }
.fx-wire.draft { stroke: var(--vscode-focusBorder, #3794ff); stroke-dasharray: 7 5; stroke-width: 2.5; }
.fx-nodes.wiring .fx-wire:not(.draft) { opacity: 0.25; }
.fx-node { position: absolute; z-index: 2; width: max-content; min-width: 150px; max-width: 280px; box-sizing: border-box; border-radius: 6px; font-size: 12px; background: var(--vscode-editorWidget-background, #252526); border: 1px solid color-mix(in srgb, hsl(var(--hue, 210) 55% 58%) 60%, transparent); box-shadow: 0 2px 6px #0004; cursor: grab; --pulse-colour: hsl(var(--hue, 210) 55% 58%); }
.fx-node.selected { border-color: var(--vscode-focusBorder, #3794ff); box-shadow: 0 0 0 1px var(--vscode-focusBorder, #3794ff), 0 2px 8px #0006; }
.fx-node.read-only .fx-node-head { background-image: repeating-linear-gradient(135deg, transparent 0 6px, #ffffff08 6px 12px); }
.fx-node.stub { border-style: dashed; opacity: 0.85; background: transparent; min-width: 110px; }
.fx-node.stub.missing { border-color: var(--vscode-errorForeground, #f48771); }
.fx-node.leaf { min-width: 0; }
.fx-node-head { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 6px 6px 0 0; background: color-mix(in srgb, hsl(var(--hue, 210) 55% 45%) 28%, transparent); white-space: nowrap; }
.fx-node.stub .fx-node-head, .fx-node.leaf .fx-node-head { border-radius: 6px; }
.fx-node-icon { width: 14px; text-align: center; flex: none; }
.fx-node-label { font-weight: 600; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.fx-node-badge { font-size: 10px; padding: 0 4px; border-radius: 6px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); flex: none; }
.fx-node-lock { flex: none; font-size: 10px; opacity: 0.75; }
.fx-node-note { padding: 0 8px 4px; font-size: 11px; opacity: 0.75; }
.fx-node-look { display: flex; align-items: center; gap: 8px; padding: 6px 8px 4px; }
.fx-node-texture { padding: 0; border: none; background: none; border-radius: 0; flex: none; cursor: pointer; line-height: 0; }
.fx-node-texture:hover img, .fx-node-texture:hover .no-texture, .fx-node-texture:focus-visible img { outline: 1px solid var(--vscode-focusBorder, #3794ff); }
.fx-node-look img, .fx-node-look .no-texture { width: 34px; height: 34px; flex: none; border: 1px solid var(--vscode-panel-border); background: repeating-conic-gradient(#555 0 25%, #777 0 50%) 0 0 / 8px 8px; object-fit: contain; }
.fx-node-look .no-texture { background: none; display: flex; align-items: center; justify-content: center; font-size: 10px; opacity: 0.6; }
.fx-node-facts { display: flex; flex-direction: column; gap: 1px; min-width: 0; font-size: 11px; }
.fx-node-facts span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.85; }
.fx-node-strip { height: 6px; margin: 0 8px 6px; border-radius: 3px; border: 1px solid #0006; }
.fx-node-rows { padding: 2px 0 4px; }
.fx-node-row { position: relative; display: flex; align-items: center; gap: 5px; height: 22px; padding: 0 16px 0 4px; white-space: nowrap; }
.fx-node-row:hover { background: var(--vscode-list-hoverBackground, rgba(128, 128, 128, 0.12)); }
.fx-node-row.selected { background: var(--vscode-list-activeSelectionBackground, rgba(55, 148, 255, 0.3)); color: var(--vscode-list-activeSelectionForeground, inherit); }
.fx-node-row.dragging { opacity: 0.4; }
.fx-node-row.drop-before::before, .fx-node-row.drop-after::after { content: ''; position: absolute; left: 0; right: 0; height: 2px; background: var(--vscode-focusBorder, #3794ff); }
.fx-node-row.drop-before::before { top: 0; }
.fx-node-row.drop-after::after { bottom: 0; }
.fx-node-handle { width: 10px; flex: none; cursor: ns-resize; opacity: 0.45; text-align: center; font-size: 10px; }
.fx-node-row:hover .fx-node-handle { opacity: 0.9; }
.fx-node-keyword { flex: none; }
.fx-node-detail { opacity: 0.7; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.fx-port { position: absolute; right: -7px; top: 50%; width: 12px; height: 12px; margin-top: -6px; box-sizing: border-box; border-radius: 50%; background: var(--vscode-editorWidget-background, #252526); border: 2px solid hsl(var(--port-hue, 210) 55% 58%); cursor: crosshair; z-index: 3; }
.fx-port.wired { background: hsl(var(--port-hue, 210) 55% 58%); }
.fx-port.locked { cursor: not-allowed; opacity: 0.5; }
.fx-port:hover:not(.locked) { transform: scale(1.25); }
.fx-node-in { position: absolute; left: -6px; top: 10px; width: 10px; height: 10px; border-radius: 50%; background: hsl(var(--hue, 210) 55% 58%); border: 2px solid var(--vscode-editorWidget-background, #252526); }
.fx-node.drop-target { box-shadow: 0 0 0 2px var(--vscode-focusBorder, #3794ff); }
.fx-node.drop-refused { box-shadow: 0 0 0 2px var(--vscode-errorForeground, #f48771); }
.fx-plane-bar { position: absolute; left: 8px; top: 8px; z-index: 5; display: flex; white-space: nowrap; align-items: center; gap: 6px; padding: 3px 6px; border-radius: 3px; background: var(--vscode-sideBar-background, var(--vscode-editor-background)); border: 1px solid var(--vscode-panel-border, #8885); box-shadow: 0 1px 4px var(--vscode-widget-shadow, #0004); }
.fx-plane-bar .zoom { font-size: 11px; min-width: 3.2em; text-align: right; color: var(--vscode-descriptionForeground, inherit); font-variant-numeric: tabular-nums; }
/* Bottom left, which the layout's left-to-right, downward runs leave empty, clear of the bar and the corner preview */
.fx-nodes .minimap { left: 12px; right: auto; width: min(160px, 24%); height: min(100px, 18%); opacity: 0.9; }
.fx-plane-empty { position: absolute; left: 0; right: 0; top: 35%; text-align: center; opacity: 0.7; padding: 0 16px; }
.fx-nodes .picker { position: absolute; z-index: 10; width: 300px; box-sizing: border-box; overflow-y: auto; padding: 8px; border-radius: 6px; background: var(--vscode-quickInput-background, var(--vscode-editorWidget-background, #252526)); color: var(--vscode-quickInput-foreground, var(--vscode-foreground)); border: 1px solid var(--vscode-widget-border, #8886); box-shadow: 0 6px 20px var(--vscode-widget-shadow, #0008); }
.fx-nodes .picker-title { font-weight: 600; font-size: 12px; margin-bottom: 6px; }
.fx-nodes .picker input { width: 100%; box-sizing: border-box; }
.fx-nodes .picker ul { list-style: none; margin: 6px 0 0; padding: 0; max-height: 240px; overflow-y: auto; overflow-x: hidden; }
.fx-nodes .picker li { padding: 2px 6px; border-radius: 3px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; line-height: 20px; }
.fx-nodes .picker li[aria-selected=true] { background: var(--vscode-quickInputList-focusBackground, var(--vscode-list-activeSelectionBackground)); color: var(--vscode-quickInputList-focusForeground, var(--vscode-list-activeSelectionForeground)); }
.fx-nodes .picker li.muted { cursor: default; }
.fx-nodes .picker li .tag { margin-left: 6px; font-size: 11px; padding: 0 4px; border-radius: 3px; border: 1px solid currentColor; font-family: var(--vscode-font-family, sans-serif); }
.fx-nodes .picker li.current { font-weight: 700; }
.fx-nodes .picker-hint { margin-top: 6px; font-size: 11px; opacity: 0.7; }
.fx-nodes .menu-column { display: flex; flex-direction: column; gap: 4px; }
.fx-nodes .menu-column button { text-align: left; }
.fx-nodes .choice-menu { width: 240px; }
.fx-nodes button.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
.fx-nodes button.primary:hover { background: var(--vscode-button-hoverBackground); }
`;
