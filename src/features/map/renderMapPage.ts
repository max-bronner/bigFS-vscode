import * as vscode from 'vscode';
import { renderWebviewPage } from '../../platform/webview/webviewPage';
import { getPageBundleOptions } from '../../platform/webview/pageBundle';
import { SCRIPTS_PAGE_STYLES } from './scriptsPageStyles';

const ICONS = {
  info: '<rect x="1.5" y="2.5" width="13" height="11" rx="1"/><rect x="2" y="3" width="4" height="10" fill="currentColor" stroke="none"/>',
  objects: '<rect x="1.5" y="2.5" width="13" height="11" rx="1"/><rect x="10" y="3" width="4" height="10" fill="currentColor" stroke="none"/>',
  overlays: '<rect x="1.5" y="2.5" width="13" height="11" rx="1"/><rect x="2" y="10" width="12" height="3" fill="currentColor" stroke="none"/>',
  immersive: '<path d="M1.5 5.5v-3h3M11.5 2.5h3v3M14.5 10.5v3h-3M4.5 13.5h-3v-3"/>',
  popout: '<rect x="1.5" y="5.5" width="9" height="9" rx="1"/><path d="M5.5 3.5v-2h9v9h-2"/>',
};

const renderToggle = (icon: keyof typeof ICONS, label: string, attributes: string): string =>
  `<button type="button" ${attributes}><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">${ICONS[icon]}</svg><span class="label">${label}</span></button>`;

export const renderMapPage = (
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  settingsBlock = '',
): string => {
  const bundle = getPageBundleOptions(extensionUri, webview, 'map');
  const [workerUri] = getPageBundleOptions(extensionUri, webview, 'mapPreviewWorker').scriptFiles;

  return renderWebviewPage({
    ...bundle,
    allow: { ...bundle.allow, img: 'data:', connect: webview.cspSource, worker: 'blob:' },
    style: `
  body { margin: 0; padding: 0; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); height: 100vh; display: flex; flex-direction: column; overflow: hidden; position: relative; }
  [hidden] { display: none !important; }
  #topbar { flex: none; min-height: 32px; box-sizing: border-box; display: flex; align-items: center; gap: 6px; padding: 2px 6px; white-space: nowrap; position: relative; z-index: 35; border-bottom: 1px solid var(--vscode-panel-border); background: var(--vscode-editorGroupHeader-tabsBackground, var(--vscode-editor-background)); }
  #topbar button { min-height: 24px; min-width: 24px; box-sizing: border-box; cursor: pointer; font: inherit; color: var(--vscode-foreground); background: transparent; border: 1px solid transparent; border-radius: 3px; padding: 0 6px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; }
  #topbar button:hover:not(:disabled) { background: var(--vscode-toolbar-hoverBackground); }
  #topbar button:focus-visible, .check-menu-item:focus-visible, .side-tabs button:focus-visible, .panel-handle:focus-visible, #immersiveExit:focus-visible, .terrain3dControls button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  #topbar button:disabled { opacity: 0.4; cursor: default; }
  #viewSwitch { display: inline-flex; flex: none; border: 1px solid var(--vscode-panel-border); border-radius: 3px; }
  #viewSwitch button { border-radius: 0; min-width: 32px; }
  #viewSwitch button[aria-checked=true] { background: var(--vscode-inputOption-activeBackground, rgba(128, 128, 128, 0.25)); color: var(--vscode-inputOption-activeForeground, inherit); outline: 1px solid var(--vscode-inputOption-activeBorder, var(--vscode-contrastActiveBorder, var(--vscode-focusBorder))); outline-offset: -1px; }
  #viewSwitch button[aria-disabled=true] { opacity: 0.45; cursor: default; }
  #layersMenu { flex: none; }
  #modeArea { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 8px; }
  #toolOptions { flex: 0 1 auto; min-width: 0; display: inline-flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; }
  #toolOptions select { width: auto; min-height: 22px; }
  #toolOptions input[type=number] { width: 3.6em; min-width: 0; }
  #toolOptions input[type=color] { width: 28px; padding: 0; }
  .tool-option { display: inline-flex; align-items: center; gap: 4px; }
  .tool-option.is-active select { background: var(--vscode-inputOption-activeBackground, rgba(128, 128, 128, 0.25)); outline: 1px solid var(--vscode-inputOption-activeBorder, var(--vscode-contrastActiveBorder, var(--vscode-focusBorder))); outline-offset: -1px; }
  #topbar button.link-button { flex: none; padding: 0 2px; color: var(--vscode-textLink-foreground); text-decoration: underline; }
  #topbar button.link-button:hover { color: var(--vscode-textLink-activeForeground, var(--vscode-textLink-foreground)); background: transparent; }
  .visually-hidden { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
  #hint { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  #modebar { flex: none; display: inline-flex; gap: 4px; }
  #modebar button { border-color: var(--vscode-button-border, var(--vscode-panel-border)); }
  .panel-toggles { flex: none; display: flex; gap: 2px; margin-left: auto; }
  .panel-toggles svg { width: 16px; height: 16px; flex: none; }
  .panel-toggles .label { display: none; }
  #topbar.labelled .panel-toggles .label { display: inline; }
  #topbar .panel-toggles button[aria-pressed=true] { background: var(--vscode-inputOption-activeBackground, rgba(128, 128, 128, 0.25)); color: var(--vscode-inputOption-activeForeground, inherit); outline: 1px solid var(--vscode-inputOption-activeBorder, var(--vscode-contrastActiveBorder, var(--vscode-focusBorder))); outline-offset: -1px; }
  #toolStrip { position: absolute; left: 8px; top: 8px; z-index: 2; display: flex; flex-direction: column; gap: 2px; padding: 2px; border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); border-radius: 4px; background: color-mix(in srgb, var(--vscode-editorWidget-background, #252526) 92%, transparent); }
  #toolStrip button { width: 28px; height: 28px; padding: 0; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; color: var(--vscode-foreground); background: transparent; border: 1px solid transparent; border-radius: 3px; }
  #toolStrip button[hidden] { display: none; }
  #toolStrip svg { width: 16px; height: 16px; }
  #toolStrip button:hover:not([aria-disabled=true]):not([aria-checked=true]) { background: var(--vscode-toolbar-hoverBackground); }
  #toolStrip button[aria-checked=true] { background: var(--vscode-inputOption-activeBackground, rgba(128, 128, 128, 0.25)); color: var(--vscode-inputOption-activeForeground, inherit); outline: 1px solid var(--vscode-inputOption-activeBorder, var(--vscode-contrastActiveBorder, var(--vscode-focusBorder))); outline-offset: -1px; }
  #toolStrip button[aria-disabled=true] { opacity: 0.4; cursor: default; }
  #toolStrip button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  #toolStrip .tool-separator { height: 1px; margin: 2px 4px; background: var(--vscode-widget-border, var(--vscode-panel-border)); }
  body.immersive #toolStrip { display: none; }
  .check-menu { position: relative; display: inline-block; }
  .check-menu-list { position: absolute; z-index: 40; min-width: 180px; padding: 4px 0; display: flex; flex-direction: column; background: var(--vscode-menu-background, var(--vscode-editorWidget-background, #252526)); color: var(--vscode-menu-foreground, var(--vscode-foreground, #ccc)); border: 1px solid var(--vscode-menu-border, var(--vscode-panel-border)); box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36)); }
  .check-menu-below .check-menu-list { top: 100%; left: 0; margin-top: 2px; }
  .check-menu-below-end .check-menu-list { top: 100%; right: 0; margin-top: 2px; }
  .palettes > summary > .check-menu, .brushes > summary > .check-menu { float: right; font-weight: normal; }
  .palettes > summary .check-menu-button, .brushes > summary .check-menu-button { padding: 0 6px; min-height: 20px; }
  .check-menu-above .check-menu-list { bottom: 100%; right: 0; margin-bottom: 4px; }
  .check-menu-item { display: block; width: 100%; text-align: left; white-space: nowrap; min-height: 24px; padding: 2px 12px 2px 26px; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; position: relative; }
  .check-menu-item:hover, .check-menu-item:focus { background: var(--vscode-menu-selectionBackground, var(--vscode-list-hoverBackground)); color: var(--vscode-menu-selectionForeground, inherit); }
  #topbar .check-menu-item { display: block; border: 0; border-radius: 0; padding: 2px 12px 2px 26px; }
  .check-menu-item[aria-checked=true]::before { content: '\\2713'; position: absolute; left: 8px; }
  .check-menu-item[role=menuitemradio][aria-checked=true]::before { content: '\\25CF'; }
  .check-menu-item[aria-disabled=true] { opacity: 0.6; cursor: default; }
  .check-menu-separator { height: 1px; margin: 4px 0; background: var(--vscode-menu-separatorBackground, var(--vscode-widget-border, var(--vscode-panel-border))); }
  #panes { flex: 1; min-height: 0; display: flex; position: relative; }
  #infoPanel, #side { flex: none; box-sizing: border-box; display: flex; flex-direction: column; min-height: 0; background: var(--vscode-sideBar-background, var(--vscode-editor-background, Canvas)); }
  #infoPanel { width: var(--info-width, clamp(240px, 26vw, 340px)); border-right: 1px solid var(--vscode-panel-border); }
  #side { width: var(--objects-width, clamp(240px, 26vw, 340px)); border-left: 1px solid var(--vscode-panel-border); }
  #info { flex: 1; overflow: auto; padding: 0 10px; }
  #create { flex: 1; overflow: auto; padding: 0 10px 10px; }
  .create-section > summary { font-weight: 600; margin: 4px 0; }
  .create-field { display: grid; grid-template-columns: 96px minmax(0, 1fr); align-items: center; gap: 6px; margin: 4px 0; }
  .create-field input[type=number], .create-field select { box-sizing: border-box; width: 100%; min-height: 24px; font: inherit; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); }
  .create-field input[type=checkbox] { justify-self: start; margin: 0; }
  .create-inline { display: flex; gap: 4px; align-items: center; min-width: 0; flex-wrap: wrap; }
  .create-inline input[type=number], .create-inline select { flex: 1 1 60px; min-width: 0; width: auto; }
  .create-panel button { font: inherit; min-height: 24px; padding: 0 8px; cursor: pointer; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; }
  .create-panel button.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  .create-panel button:disabled { opacity: 0.5; cursor: default; }
  .create-panel button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
  .create-panel button svg { width: 16px; height: 16px; vertical-align: middle; }
  .create-link[aria-pressed=true] { background: var(--vscode-inputOption-activeBackground, rgba(128, 128, 128, 0.25)); outline: 1px solid var(--vscode-inputOption-activeBorder, var(--vscode-focusBorder)); }
  .create-chips { display: flex; gap: 4px; margin: 2px 0 4px 102px; flex-wrap: wrap; }
  .create-chips .create-chip { min-height: 20px; padding: 0 6px; font-size: 0.9em; }
  .create-readout { font-size: 0.9em; margin: 2px 0; }
  .create-note { font-size: 0.9em; margin: 2px 0; } .create-note:empty { display: none; }
  .create-note.warning, .create-report.warning { color: var(--vscode-editorWarning-foreground, #cca700); }
  .create-note.error { color: var(--vscode-errorForeground, #f14c4c); }
  .create-controls { border: 0; margin: 0; padding: 0; min-width: 0; } .create-controls:disabled { opacity: 0.6; }
  .create-toggle { display: flex; align-items: center; gap: 4px; margin: 4px 0; }
  .create-group { margin: 2px 0 2px 4px; } .create-group > summary { margin: 2px 0; }
  .biome-picker { position: relative; min-width: 0; }
  .create-panel .biome-picker-button { display: flex; width: 100%; justify-content: space-between; align-items: center; gap: 6px; padding: 2px 6px; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border, var(--vscode-panel-border)); border-radius: 2px; text-align: left; }
  .create-panel .biome-picker-button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .biome-picker-popup { position: absolute; z-index: 20; left: 0; right: 0; top: calc(100% + 2px); max-height: 280px; display: flex; flex-direction: column; gap: 4px; padding: 4px; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-focusBorder); border-radius: 2px; box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.35)); }
  .biome-picker-popup[hidden] { display: none; }
  .biome-picker-popup input[type=search] { width: 100%; box-sizing: border-box; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); }
  .biome-picker-list { overflow-y: auto; min-height: 0; }
  .biome-picker-option { display: flex; align-items: center; gap: 4px; padding: 1px 2px; }
  .biome-picker-option[hidden] { display: none; }
  .biome-picker-option:hover { background: var(--vscode-list-hoverBackground); }
  .biome-picker-option:focus-within { background: var(--vscode-list-focusBackground, var(--vscode-list-hoverBackground)); outline: 1px solid var(--vscode-list-focusOutline, var(--vscode-focusBorder)); outline-offset: -1px; }
  .biome-picker-empty, .biome-picker-note { font-size: 0.9em; opacity: 0.8; }
  .biome-picker-empty[hidden] { display: none; }
  .biome-picker-chosen { margin-top: 3px; color: var(--vscode-foreground); white-space: normal; overflow-wrap: anywhere; line-height: 1.35; }
  .create-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 4px; margin: 4px 0 6px; }
  .create-panel .create-card { display: grid; grid-template-rows: auto auto 1fr; justify-items: center; gap: 2px; padding: 6px 4px; min-height: 0; text-align: center; white-space: normal; background: transparent; color: var(--vscode-foreground); border: 1px solid var(--vscode-panel-border); border-radius: 3px; }
  .create-panel .create-card svg { width: 40px; height: 28px; }
  .create-card .create-card-name { font-weight: 600; }
  .create-card .create-card-summary { font-size: 0.85em; opacity: 0.8; line-height: 1.25; }
  .create-panel .create-card[aria-checked=true] { background: var(--vscode-inputOption-activeBackground, rgba(128, 128, 128, 0.25)); border-color: var(--vscode-inputOption-activeBorder, var(--vscode-focusBorder)); }
  .create-card.unfit { opacity: 0.55; }
  .create-field select.create-auto { color: var(--vscode-descriptionForeground, var(--vscode-input-foreground)); }
  .create-group-changed::after { content: ' \\2022'; color: var(--vscode-focusBorder); }
  .create-sketch > button.primary { width: 100%; margin: 4px 0; }
  .sketch-board { position: absolute; inset: 0; z-index: 6; display: flex; flex-direction: column; background: var(--vscode-editor-background); }
  .sketch-board[hidden] { display: none; }
  .sketch-bar { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; overflow-x: auto; white-space: nowrap; padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border); background: var(--vscode-editorWidget-background, var(--vscode-editor-background)); }
  .sketch-bar button, .sketch-strip button { font: inherit; min-height: 24px; padding: 0 8px; cursor: pointer; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; }
  .sketch-bar button.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  .sketch-bar button:disabled { opacity: 0.5; cursor: default; }
  .sketch-bar button:focus-visible, .sketch-strip button:focus-visible, .sketch-board-canvas:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .sketch-bar-item { display: inline-flex; align-items: center; gap: 4px; } .sketch-bar-item[hidden] { display: none; }
  .sketch-bar select { font: inherit; max-width: 170px; color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, var(--vscode-panel-border)); }
  .sketch-spacer { flex: 1; } .sketch-bar input[type=range] { width: 80px; }
  .sketch-views { display: inline-flex; } .sketch-views button { border-radius: 0; } .sketch-views button[aria-checked=true], .sketch-biomes button[aria-checked=true] { background: var(--vscode-inputOption-activeBackground, rgba(128, 128, 128, 0.35)); outline: 1px solid var(--vscode-inputOption-activeBorder, var(--vscode-focusBorder)); outline-offset: -1px; }
  .sketch-biomes { display: inline-flex; gap: 3px; flex-wrap: wrap; } .sketch-biomes[hidden] { display: none; }
  .sketch-biomes button::before { content: ''; display: inline-block; width: 9px; height: 9px; margin-right: 4px; border-radius: 2px; background: var(--swatch); }
  .sketch-body { flex: 1; display: flex; min-height: 0; position: relative; }
  .sketch-strip { flex: none; width: 132px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; padding: 6px; border-right: 1px solid var(--vscode-panel-border); background: color-mix(in srgb, var(--vscode-editorWidget-background, #252526) 92%, transparent); }
  .sketch-group { margin: 6px 2px 2px; font-size: 0.85em; font-weight: 600; opacity: 0.8; text-transform: uppercase; letter-spacing: 0.04em; }
  .sketch-strip .sketch-tool { display: flex; align-items: center; gap: 6px; text-align: left; background: transparent; color: var(--vscode-foreground); border: 1px solid transparent; }
  .sketch-strip .sketch-tool:hover { background: var(--vscode-toolbar-hoverBackground); }
  .sketch-strip .sketch-tool[aria-checked=true] { background: var(--vscode-inputOption-activeBackground, rgba(128, 128, 128, 0.25)); outline: 1px solid var(--vscode-inputOption-activeBorder, var(--vscode-focusBorder)); outline-offset: -1px; }
  .sketch-swatch { flex: none; width: 12px; height: 12px; background: var(--swatch); border: 1px solid rgba(255, 255, 255, 0.45); box-sizing: border-box; }
  .sketch-swatch.area { border-radius: 3px; } .sketch-swatch.marker { border-radius: 50%; } .sketch-swatch.line { height: 6px; border-radius: 2px; }
  .sketch-swatch.select { border: 0; background: none; } .sketch-swatch.select::before { content: '\\2196'; font-size: 12px; line-height: 12px; }
  .sketch-board-canvas { flex: 1; min-width: 0; touch-action: none; cursor: crosshair; }
  .sketch-status { position: absolute; left: 140px; bottom: 6px; padding: 2px 8px; border-radius: 3px; font-size: 0.9em; pointer-events: none; color: var(--vscode-foreground); background: color-mix(in srgb, var(--vscode-editorWidget-background, #252526) 85%, transparent); }
  .create-actions { display: flex; gap: 6px; flex-wrap: wrap; margin: 6px 0; }
  .create-report { font-family: var(--vscode-editor-font-family, monospace); font-size: 0.85em; white-space: pre-wrap; word-break: break-word; }
  .create-panel .texture-budget { display: none; }
  .create-foot { border-top: 1px solid var(--vscode-panel-border); margin-top: 8px; padding-top: 8px; }
  #createPreview { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated; z-index: 5; background: var(--vscode-editor-background); }
  #renderStats { flex: none; margin: 0; padding: 4px 10px; max-height: 40%; overflow: auto; border-top: 1px solid var(--vscode-panel-border); }
  #renderStatsText { white-space: pre-wrap; font-size: 0.9em; margin-top: 4px; }
  .panel-handle { flex: none; width: 4px; margin: 0 -2px; z-index: 5; cursor: ew-resize; position: relative; }
  .panel-handle:hover, .panel-handle:active { background: var(--vscode-sash-hoverBorder, var(--vscode-focusBorder)); }
  body:not(.width-wide) .panel-handle, #infoPanel[hidden] + .panel-handle, .panel-handle:has(+ #side[hidden]) { display: none; }
  body.width-narrow #infoPanel, body.width-narrow #side { position: absolute; top: 0; bottom: 0; z-index: 30; width: min(340px, 85vw); box-shadow: 0 0 12px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.5)); }
  body.width-narrow #infoPanel { left: 0; } body.width-narrow #side { right: 0; }
  .side-tabs { flex: none; display: flex; gap: 2px; padding: 0 6px; border-bottom: 1px solid var(--vscode-panel-border); }
  .side-tabs button { min-height: 28px; padding: 0 10px; cursor: pointer; font: inherit; color: var(--vscode-foreground); opacity: 0.75; background: transparent; border: 0; border-bottom: 2px solid transparent; }
  .side-tabs button[aria-selected=true] { opacity: 1; border-bottom-color: var(--vscode-panelTitle-activeBorder, var(--vscode-focusBorder)); }
  #objectsTab, #playgroundTab { flex: 1; min-height: 0; overflow: auto; padding: 0 10px; display: flex; flex-direction: column; }
  main { flex: 1; display: flex; flex-direction: column; min-width: 0; position: relative; }
  body.immersive #topbar, body.immersive #infoPanel, body.immersive #side, body.immersive .panel-handle { display: none !important; }
  body.immersive .terrain3dOverlay, body.hide-overlays .terrain3dOverlay { visibility: hidden; }
  body.immersive .terrain3dModes, body.hide-overlays .terrain3dModes { display: none !important; }
  #immersiveExit { position: absolute; top: 8px; right: 8px; z-index: 40; min-height: 24px; padding: 2px 10px; cursor: pointer; font: inherit; border-radius: 12px; color: var(--vscode-button-secondaryForeground, var(--vscode-foreground, #fff)); background: var(--vscode-button-secondaryBackground, var(--vscode-editorWidget-background, #3a3d41)); border: 1px solid var(--vscode-contrastBorder, var(--vscode-panel-border)); transition: opacity 0.4s; }
  #immersiveExit.faded:not(:focus-visible):not(:hover) { opacity: 0.3; }
  #stage { flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; background: var(--vscode-editor-background); position: relative; }
  canvas { cursor: crosshair; }
  canvas.terrain3d { position: absolute; inset: 0; width: 100%; height: 100%; cursor: grab; outline: none; }
  canvas.terrain3d:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .terrain3dBottom { position: absolute; left: 8px; right: 8px; bottom: 8px; z-index: 2; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; pointer-events: none; }
  .terrain3dControls { display: flex; gap: 4px; pointer-events: auto; }
  .terrain3dControls > * { flex: none; white-space: nowrap; } .terrain3dControls > select { width: auto; }
  .terrain3dControls > button, .terrain3dControls > select, .terrain3dControls .check-menu-button { min-height: 24px; min-width: 24px; }
  .terrain3dModes { align-self: stretch; pointer-events: none; padding: 2px 6px; background: var(--vscode-editorWidget-background, #252526); color: var(--vscode-foreground, #ccc); border: 1px solid var(--vscode-panel-border); opacity: 0.9; font-size: 11px; }
  .terrain3dHelp { position: absolute; right: 8px; bottom: 44px; z-index: 3; max-height: calc(100% - 60px); overflow: auto; padding: 6px 10px; background: var(--vscode-editorWidget-background, #252526); color: var(--vscode-foreground, #ccc); border: 1px solid var(--vscode-panel-border); line-height: 1.6; }
  .terrain3dHelp strong { display: block; margin-top: 4px; }
  .terrain3dHelp kbd { display: inline-block; min-width: 13em; font-family: var(--vscode-editor-font-family); }
  #terrainStatus { position: absolute; left: 48px; top: 8px; right: 8px; z-index: 1; white-space: pre-wrap; pointer-events: none; padding: 4px 8px; background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-panel-border); opacity: 0.9; }
  h2 { font-size: 1.2em; margin: 10px 0 6px; } h3 { font-size: 1em; margin: 12px 0 4px; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; margin: 0; } dt { opacity: 0.7; } dd { margin: 0; }
  table.dict { border-collapse: collapse; width: 100%; } table.dict td { padding: 2px 4px; border-bottom: 1px solid var(--vscode-panel-border); vertical-align: middle; }
  td.key { font-family: var(--vscode-editor-font-family, monospace); opacity: 0.85; width: 45%; word-break: break-all; }
  input, select { color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); padding: 2px 4px; font: inherit; width: 100%; box-sizing: border-box; }
  input[type=checkbox] { width: auto; }
  input.invalid { border-color: var(--vscode-inputValidation-errorBorder); }
  .field { display: grid; grid-template-columns: 90px 1fr; align-items: center; gap: 6px; margin: 4px 0; }
  .field-row { display: flex; gap: 4px; align-items: center; min-width: 0; } .field-row > input, .field-row > select { flex: 1 1 auto; min-width: 0; } .field-row > span { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
  .field-row > input[type=color] { flex: 0 0 44px; height: 22px; padding: 0 2px; }
  button.field-button { flex: none; white-space: nowrap; cursor: pointer; padding: 2px 8px; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: 1px solid var(--vscode-button-border, transparent); font: inherit; }
  button.field-button:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); } button.field-button:disabled { opacity: 0.5; cursor: default; }
  textarea { color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); padding: 2px 4px; font: inherit; width: 100%; box-sizing: border-box; resize: vertical; }
  details { margin: 6px 0; } summary { cursor: pointer; }
  .outliner-bar { display: flex; gap: 4px; align-items: center; margin: 8px 0 4px; }
  .outliner-bar #filter { flex: 1 1 auto; min-width: 0; }
  .outliner-bar .check-menu-button { white-space: nowrap; min-height: 24px; box-sizing: border-box; cursor: pointer; font: inherit; padding: 0 6px; border-radius: 2px; color: var(--vscode-dropdown-foreground, var(--vscode-foreground)); background: var(--vscode-dropdown-background, transparent); border: 1px solid var(--vscode-dropdown-border, var(--vscode-panel-border)); }
  .outliner-bar .check-menu-button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .outliner-bar .check-menu-below .check-menu-list { left: auto; right: 0; }
  #objects { flex: 0 1 auto; max-height: 45%; overflow: auto; min-height: 120px; position: relative; outline: none; }
  #objects:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .outliner-rows { position: relative; }
  .outliner-row { position: absolute; left: 0; right: 0; height: 22px; box-sizing: border-box; padding: 0 4px 0 22px; display: flex; align-items: center; gap: 6px; cursor: pointer; white-space: nowrap; overflow: hidden; }
  .outliner-row .label { overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; min-width: 0; }
  .outliner-row .muted { overflow: hidden; text-overflow: ellipsis; flex: 1 1 auto; min-width: 0; text-align: right; }
  .outliner-row.group { padding-left: 4px; font-weight: 600; }
  .outliner-row .twisty { display: inline-block; width: 14px; flex: none; }
  .outliner-row:hover { background: var(--vscode-list-hoverBackground); }
  .outliner-row.selected { background: var(--vscode-list-inactiveSelectionBackground); color: var(--vscode-list-inactiveSelectionForeground, inherit); }
  #objects:focus .outliner-row.selected { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
  #objects:focus .outliner-row.focused { outline: 1px solid var(--vscode-list-focusOutline, var(--vscode-focusBorder)); outline-offset: -1px; }
  .outliner-row.readonly-row .label { font-style: italic; }
  body.vscode-high-contrast .outliner-row.selected, body.vscode-high-contrast-light .outliner-row.selected { outline: 1px dashed var(--vscode-contrastActiveBorder, var(--vscode-focusBorder)); outline-offset: -1px; }
  body.vscode-high-contrast #objects:focus .outliner-row.focused, body.vscode-high-contrast-light #objects:focus .outliner-row.focused { outline-style: solid; }
  .script-references summary { margin-top: 6px; }
  button.script-reference { display: block; width: 100%; text-align: left; padding: 2px 4px; margin: 1px 0; cursor: pointer; color: inherit; background: transparent; border: 1px solid transparent; font: inherit; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  button.script-reference:hover { background: var(--vscode-list-hoverBackground); }
  button.script-reference:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .team-reference { margin: 1px 0; padding: 2px 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rename-guard { display: flex; gap: 4px; flex-wrap: wrap; margin: 2px 0 6px 96px; padding: 4px; border: 1px solid var(--vscode-inputValidation-infoBorder, var(--vscode-focusBorder)); background: var(--vscode-inputValidation-infoBackground, transparent); }
  .rename-guard button { cursor: pointer; padding: 2px 8px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 1px solid var(--vscode-button-border, transparent); }
  .rename-guard button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  table.points { border-collapse: collapse; width: 100%; } table.points th { text-align: left; font-weight: normal; opacity: 0.7; } table.points td { padding: 1px 2px; }
  table.points td:first-child { width: 24px; }
  table.lights { border-collapse: collapse; width: 100%; font-size: 0.9em; } table.lights th, table.lights td { padding: 2px 3px; border-bottom: 1px solid var(--vscode-panel-border); vertical-align: top; text-align: left; }
  .lights-scroller { overflow-x: auto; }
  table.lights { font-size: 0.85em; } table.lights th { font-weight: normal; opacity: 0.75; } table.lights th:first-child { min-width: 52px; }
  table.lights td div { font-family: var(--vscode-editor-font-family, monospace); white-space: nowrap; letter-spacing: -0.02em; }
  .swatch-arrow { display: inline-block; width: 11px; margin-right: 1px; opacity: 0.7; }
  .swatch { display: inline-block; width: 9px; height: 9px; margin-right: 3px; border: 1px solid var(--vscode-panel-border); vertical-align: middle; }
  .object { padding: 2px 4px; cursor: pointer; display: flex; justify-content: space-between; gap: 6px; }
  .object:hover { background: var(--vscode-list-hoverBackground); }
  .object.selected { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
  #object { flex: 1 1 auto; min-height: 0; border-top: 1px solid var(--vscode-panel-border); overflow: auto; }
  .muted { opacity: 0.65; }
  .problems { color: var(--vscode-editorWarning-foreground); }
  .script { margin-left: 12px; } .script .calls { margin: 0 0 4px 22px; opacity: 0.8; font-family: var(--vscode-editor-font-family, monospace); font-size: 0.9em; }
  button.play { padding: 0 4px; margin: 0 2px; font-size: 0.85em; cursor: pointer; }
  .script label { display: flex; gap: 4px; align-items: center; }
  .light { display: grid; grid-template-columns: 70px 28px repeat(3, 1fr); gap: 3px; align-items: center; }
  .toolbar, .addproperty { display: flex; gap: 4px; margin: 4px 0; flex-wrap: wrap; }
  .addproperty input { flex: 1 1 60px; width: auto; min-width: 0; } .addproperty select { width: auto; }
  button.icon { padding: 0 6px; cursor: pointer; margin-left: 4px; }
  body.readonly .edit-only { display: none; }
  #playground { border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 6px; }
  #playground .toolbar { align-items: center; }
  #playground select { width: auto; flex: 1 1 auto; }
  #playground input[type=color] { width: 32px; padding: 0; }
  .playground-list { max-height: 140px; overflow: auto; }
  .playground-details h3 { margin: 8px 0 4px; }
  .playground-abilities details { margin: 2px 0; }
  button.playground-ability { display: block; width: 100%; text-align: left; margin: 2px 0; cursor: pointer; }
  .search-picker { position: relative; flex: 1 1 auto; min-width: 0; }
  .search-picker-list { position: absolute; left: 0; right: 0; top: 100%; z-index: 10; max-height: 240px; overflow: auto; background: var(--vscode-dropdown-background, var(--vscode-input-background)); border: 1px solid var(--vscode-dropdown-border, var(--vscode-panel-border)); }
  .search-picker-option, .search-picker-empty { padding: 2px 6px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .search-picker-option.active { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
  .search-picker:has(.search-picker-toggle) { display: flex; min-width: 0; } .search-picker:has(.search-picker-toggle) > input { flex: 1 1 auto; min-width: 0; }
  button.search-picker-toggle { flex: none; padding: 0 4px; cursor: pointer; color: var(--vscode-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); }
  .water-inspector { display: contents; }
  canvas.terrain3d.placing { cursor: crosshair; }
  .playground-palette { display: flex; flex-direction: column; gap: 2px; margin: 4px 0; }
  .playground-palette-list { max-height: 180px; overflow: auto; border: 1px solid var(--vscode-panel-border); }
  .palette-entry { padding: 2px 6px; cursor: grab; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; user-select: none; touch-action: none; }
  .palette-entry:hover { background: var(--vscode-list-hoverBackground); }
  .palette-entry:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .palette-entry.armed { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
  .palette-entry.dummy { font-style: italic; border-bottom: 1px solid var(--vscode-panel-border); }
  .palette-entry.dummy::before { content: '\\25CE  '; }
  .playground-selection-box { position: absolute; pointer-events: none; border: 1px solid #7fe07f; background: rgba(127, 224, 127, 0.12); z-index: 5; }
  .playground-selection-box.map-selection-box { border-color: var(--vscode-focusBorder, #3794ff); background: color-mix(in srgb, var(--vscode-focusBorder, #3794ff) 15%, transparent); }
  .add-to-map { align-items: center; padding: 6px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  .add-to-map select { width: auto; flex: 1 1 auto; min-width: 0; }
  canvas.edit-overlay { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1; }
  canvas.minimap { position: absolute; left: 8px; bottom: 8px; z-index: 3; cursor: crosshair; border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); box-shadow: 0 0 6px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.5)); }
  .replace-form { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin: 0 0 4px; }
  .replace-form input { flex: 1 1 120px; min-width: 0; }
  canvas.terrain3d.over-handle { cursor: grab; }
  .tool-option-group { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; min-width: 0; }
  .texture-pick { max-width: 16em; overflow: hidden; text-overflow: ellipsis; }
  .texture-swatch { display: inline-block; flex: none; width: 16px; height: 16px; border: 1px solid var(--vscode-panel-border); border-radius: 2px; }
  .texture-menu { width: 280px; max-height: min(420px, 70vh); overflow: auto; white-space: normal; }
  .texture-heading { padding: 2px 8px; font-weight: 600; }
  #topbar .texture-item, #topbar .texture-result { display: flex; align-items: center; gap: 6px; padding: 2px 8px; justify-content: flex-start; }
  #topbar .texture-item[aria-pressed=true] { background: var(--vscode-list-activeSelectionBackground, rgba(128, 128, 128, 0.25)); color: var(--vscode-list-activeSelectionForeground, inherit); }
  .texture-item .texture-swatch { width: 28px; height: 28px; }
  .brush-swatch { display: inline-flex; flex-wrap: wrap; overflow: hidden; }
  .brush-swatch > * { flex: none; border: none; border-radius: 0; }
  .texture-search { margin: 6px 8px 2px; width: calc(100% - 16px); box-sizing: border-box; }
  .texture-reason { padding: 2px 8px; }
  .texture-budget { font-variant-numeric: tabular-nums; }
  .texture-budget.over-hard { color: var(--vscode-editorError-foreground, #f14c4c); }
  #topbar .texture-import-entry, .texture-import-entry { display: block; margin: 2px 8px; padding: 2px 6px; text-align: left; width: calc(100% - 16px); box-sizing: border-box; }
  .texture-row { display: flex; align-items: center; }
  .texture-row .texture-item { flex: 1; min-width: 0; }
  #topbar .texture-edit, .texture-edit { flex: none; min-width: 24px; min-height: 24px; margin-right: 4px; padding: 0 4px; border: 1px solid transparent; border-radius: 3px; background: transparent; color: inherit; font: inherit; cursor: pointer; opacity: 0.7; }
  .texture-edit:hover, .texture-edit:focus-visible { opacity: 1; background: var(--vscode-toolbar-hoverBackground, rgba(128, 128, 128, 0.2)); }
  .texture-edit:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .texture-menu.texture-drop { outline: 2px dashed var(--vscode-focusBorder, #0078d4); outline-offset: -2px; }
  .texture-import-backdrop { position: fixed; inset: 0; z-index: 100; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.45); }
  .texture-import-backdrop[hidden] { display: none; }
  .texture-import { width: min(720px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow: auto; box-sizing: border-box; padding: 12px 16px; display: flex; flex-direction: column; gap: 8px; background: var(--vscode-editorWidget-background, #252526); color: var(--vscode-editorWidget-foreground, var(--vscode-foreground, #ccc)); border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border, #454545)); box-shadow: 0 4px 16px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.5)); }
  .texture-import-heading { margin: 0; font-size: 1.15em; }
  .texture-import-about { margin: 0; }
  .texture-import-rows { display: flex; flex-direction: column; gap: 6px; }
  .texture-import-row { display: grid; grid-template-columns: 40px minmax(0, 14em) minmax(0, 1fr); gap: 4px 10px; align-items: start; padding: 6px 0; border-top: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35)); }
  .texture-import-thumbnail { width: 40px; height: 40px; border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.4)); }
  .texture-import-files { display: flex; flex-direction: column; min-width: 0; } .texture-import-files > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .texture-import-files > .texture-import-size { white-space: normal; }
  .texture-import-fields { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .texture-import-name { width: 100%; box-sizing: border-box; }
  .texture-import-choices { display: flex; flex-wrap: wrap; gap: 4px; } .texture-import-choices select { width: auto; flex: 1 1 8em; min-width: 0; }
  .texture-import-notes { margin: 0; padding-left: 1.2em; font-size: 0.92em; opacity: 0.85; }
  .texture-import-problem, .texture-import-refusal, .texture-import-status.texture-import-error { color: var(--vscode-errorForeground, #f14c4c); }
  .texture-import-target { display: flex; align-items: center; gap: 6px; } .texture-import-target > span { white-space: nowrap; } .texture-import-target select { width: auto; flex: 1 1 auto; min-width: 0; }
  .texture-import-budget { font-variant-numeric: tabular-nums; } .texture-import-budget.over-hard > span:first-child { color: var(--vscode-editorError-foreground, #f14c4c); }
  .texture-import-buttons { display: flex; justify-content: flex-end; gap: 6px; }
  .auto-paint-panel { width: 500px; max-height: min(420px, 70vh); overflow: auto; white-space: normal; padding: 4px 0; }
  .auto-paint-switch { display: flex; align-items: center; gap: 4px; padding: 2px 8px; }
  .auto-paint-rule { display: flex; align-items: center; gap: 4px; padding: 2px 8px; white-space: nowrap; }
  .auto-paint-rule input[type=number] { width: 5em; }
  .auto-paint-rule select:last-of-type { flex: 1 1 auto; min-width: 0; }
  .auto-paint-actions { display: flex; gap: 6px; padding: 4px 8px; }
  .cliff-texture { display: inline-flex; align-items: center; gap: 4px; } .cliff-texture .texture-budget { display: none; }
  #topbar .texture-none { padding-left: 8px; }
  details.brushes { margin: 8px 0; } details.brushes > summary { cursor: pointer; font-weight: 600; margin-bottom: 4px; }
  .brush-row { display: flex; justify-content: space-between; gap: 8px; padding: 2px 4px; cursor: pointer; }
  .brush-row:hover { background: var(--vscode-list-hoverBackground); }
  .brush-row[aria-selected=true] { background: var(--vscode-list-inactiveSelectionBackground); }
  .brush-row:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .brush-row.armed .label { font-weight: 600; }
  .brush-actions { flex-wrap: wrap; }
  .brush-form > label { display: flex; align-items: center; gap: 6px; margin: 4px 0; } .brush-form > label input { flex: 1; min-width: 0; }
  table.brush-rows { table-layout: fixed; width: 100%; } .brush-rows th { text-align: left; font-weight: normal; opacity: 0.75; }
  .brush-rows input, .brush-rows select { width: 100%; min-width: 0; box-sizing: border-box; }
  .brush-objects { display: flex; flex-direction: column; gap: 4px; max-height: 260px; overflow: auto; }
  .brush-object { border-bottom: 1px solid var(--vscode-panel-border); padding: 2px 0 4px; }
  .brush-object-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; } .brush-object-head .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .brush-object-fields { display: flex; flex-wrap: wrap; gap: 2px 10px; } .brush-object-fields label { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
  .brush-object-fields input[type=number] { width: 52px; }
  .brush-fieldset { border: 1px solid var(--vscode-panel-border); margin: 6px 0; padding: 2px 6px 4px; } .brush-fieldset legend { opacity: 0.75; padding: 0 4px; }
  .brush-options { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 10px; margin: 6px 0; }
  .brush-options label { display: flex; justify-content: space-between; align-items: center; gap: 4px; } .brush-options input[type=number] { width: 64px; }
  .brush-texture { border: 1px solid var(--vscode-panel-border); margin: 6px 0; padding: 2px 6px 4px; } .brush-texture legend { opacity: 0.75; padding: 0 4px; }
  .band-bar { position: relative; display: flex; height: 18px; margin: 8px 4px; border: 1px solid var(--vscode-panel-border); user-select: none; }
  .band-segment { display: flex; align-items: center; justify-content: center; overflow: hidden; font-size: 11px; }
  .band-handle { position: absolute; top: -4px; bottom: -4px; width: 8px; margin-left: -4px; border-radius: 2px; background: var(--vscode-foreground, #ccc); border: 1px solid var(--vscode-editor-background, #1e1e1e); opacity: 0.85; cursor: ew-resize; touch-action: none; }
  .band-row { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; padding: 2px 0; } .band-row label { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
  .band-row input[type=number] { width: 52px; } .band-name { min-width: 56px; padding-left: 4px; border-left: 4px solid; } .band-width { min-width: 90px; }
  .band-segment.band-0 { background: rgba(79, 193, 255, 0.35); } .band-name.band-0 { border-color: rgb(79, 193, 255); }
  .band-segment.band-1 { background: rgba(137, 209, 133, 0.35); } .band-name.band-1 { border-color: rgb(137, 209, 133); }
  .band-segment.band-2 { background: rgba(204, 167, 0, 0.35); } .band-name.band-2 { border-color: rgb(204, 167, 0); }
  .band-segment.band-3 { background: rgba(197, 134, 192, 0.35); } .band-name.band-3 { border-color: rgb(197, 134, 192); }
  .band-segment.band-4 { background: rgba(244, 135, 113, 0.35); } .band-name.band-4 { border-color: rgb(244, 135, 113); }
  .band-segment.band-5 { background: rgba(156, 220, 254, 0.35); } .band-name.band-5 { border-color: rgb(156, 220, 254); }
  .brush-texture th.column-swatch { width: 22px; } .brush-texture th.column-cover { width: 42px; } .brush-texture th.column-value { width: 40px; } .brush-texture th.column-band { width: 40px; } .brush-texture th.column-remove { width: 24px; }
  details.catalogue { margin: 8px 0; } details.catalogue > summary { cursor: pointer; font-weight: 600; margin-bottom: 4px; }
  .catalogue-filters { flex-wrap: wrap; gap: 4px; margin: 4px 0; } .catalogue-filters input[type=search] { flex: 1; min-width: 80px; }
  .catalogue-list { max-height: 280px; overflow: auto; border: 1px solid var(--vscode-panel-border); }
  .catalogue-row { display: flex; align-items: center; gap: 6px; padding: 2px 4px; cursor: pointer; } .catalogue-row:hover { background: var(--vscode-list-hoverBackground); }
  .catalogue-row[aria-selected=true] { background: var(--vscode-list-inactiveSelectionBackground); } .catalogue-row.unused { opacity: 0.6; }
  .catalogue-row:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .catalogue-row .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .catalogue-row .muted { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 55%; }
  .catalogue-swatch { flex: none; width: 20px; height: 20px; border: 1px solid var(--vscode-panel-border); background: var(--vscode-editorWidget-background); }
  .catalogue-details { margin: 6px 0; } .catalogue-details .label { font-weight: 600; } .catalogue-evidence { margin: 2px 0 4px; padding-left: 18px; }
  .catalogue-heading { font-weight: 600; margin: 8px 0 2px; } .catalogue-actions { flex-wrap: wrap; margin-top: 4px; }
  .catalogue-actions .texture-budget { display: none; }
  .catalogue-checks label { display: inline-flex; align-items: center; gap: 3px; margin-right: 8px; white-space: nowrap; }
  .brush-texture .texture-picker { position: relative; display: inline-flex; }
  .texture-menu, .picker-popup { overscroll-behavior: contain; }
  .template-picker { position: relative; display: inline-flex; }
  .picker-popup { position: fixed; z-index: 45; width: 300px; display: flex; flex-direction: column; background: var(--vscode-menu-background, var(--vscode-editorWidget-background, #252526)); color: var(--vscode-menu-foreground, var(--vscode-foreground, #ccc)); border: 1px solid var(--vscode-menu-border, var(--vscode-panel-border)); box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36)); }
  .picker-search { margin: 6px; box-sizing: border-box; }
  .picker-list { flex: 1; min-height: 0; overflow: auto; padding-bottom: 4px; }
  .picker-group > summary { cursor: pointer; padding: 2px 8px; font-weight: 600; position: sticky; top: 0; background: inherit; background: var(--vscode-menu-background, var(--vscode-editorWidget-background, #252526)); }
  .picker-item { display: flex; align-items: center; gap: 6px; width: 100%; text-align: left; padding: 2px 8px 2px 20px; border: none; background: none; color: inherit; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .picker-item:hover, .picker-item:focus { background: var(--vscode-list-hoverBackground); outline: none; }
  .picker-status { padding: 2px 8px; }
  .hover-preview { position: fixed; z-index: 50; padding: 6px; pointer-events: none; background: var(--vscode-editorHoverWidget-background, #252526); color: var(--vscode-editorHoverWidget-foreground, inherit); border: 1px solid var(--vscode-editorHoverWidget-border, var(--vscode-panel-border)); box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36)); }
  .hover-preview-picture { width: 128px; height: 128px; display: flex; align-items: center; justify-content: center; background: repeating-conic-gradient(rgba(128, 128, 128, 0.18) 0 25%, transparent 0 50%) 0 0 / 16px 16px; }
  .hover-preview-picture img { width: 128px; height: 128px; } .hover-preview-caption { max-width: 128px; margin-top: 4px; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .texture-preview { display: block; width: 128px; height: 128px; }
  .drag-label { position: fixed; z-index: 60; pointer-events: none; padding: 1px 6px; background: var(--vscode-list-activeSelectionBackground, #094771); color: var(--vscode-list-activeSelectionForeground, #fff); border-radius: 2px; }
  body.item-dragging, body.item-dragging * { cursor: grabbing !important; }
  [data-drop].drop-over { outline: 1px dashed var(--vscode-focusBorder); outline-offset: -1px; background: var(--vscode-list-dropBackground, rgba(0, 120, 212, 0.18)); }
  body.item-dragging .palette-tree, body.item-dragging .brush-list, body.item-dragging .brush-row, body.item-dragging .brush-form:not([hidden]) { outline: 1px dashed var(--vscode-focusBorder, #0078d4); outline-offset: -1px; }
  body.item-dragging .brush-list { padding-bottom: 26px; position: relative; }
  body.item-dragging .brush-list::after { content: ${JSON.stringify(vscode.l10n.t('Drop here for a new map brush · on a brush to add to it'))}; position: absolute; left: 4px; right: 4px; bottom: 4px; font-size: 11px; opacity: 0.75; pointer-events: none; }
  body.item-dragging [data-drop].drop-over { outline: 2px solid var(--vscode-focusBorder, #0078d4); outline-offset: -2px; }
  .thumb-slot { display: inline-block; flex: none; box-sizing: border-box; border-radius: 2px; background-position: center; background-repeat: no-repeat; background-size: cover; }
  .thumb-model { background-size: contain; background-color: rgba(128, 128, 128, 0.12); }
  .thumb-model.thumb-none { opacity: 0.4; }
  .thumb-texture { border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.4)); }
  .picker-item .label { overflow: hidden; text-overflow: ellipsis; }
  .texture-item, .texture-result { display: flex; align-items: center; gap: 6px; }
  .brush-thumbnails { display: inline-flex; gap: 2px; margin-left: auto; }
  .palette-adders { flex-wrap: wrap; margin-top: 2px; } .palette-adders .texture-budget { display: none; }
  details.palettes { margin: 8px 0; } details.palettes > summary { cursor: pointer; font-weight: 600; margin-bottom: 4px; }
  .palette-tree { min-height: 24px; max-height: 320px; overflow: auto; }
  .palette-folder, .palette-item { display: flex; align-items: center; gap: 6px; padding: 2px 4px; cursor: pointer; user-select: none; touch-action: none; }
  .palette-folder .label, .palette-item .label { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .palette-folder .label { font-weight: 600; }
  .palette-folder:hover, .palette-item:hover { background: var(--vscode-list-hoverBackground); }
  .palette-folder[aria-selected=true], .palette-item[aria-selected=true] { background: var(--vscode-list-inactiveSelectionBackground); }
  .palette-folder:focus-visible, .palette-item:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .palette-toggle { width: 10px; opacity: 0.8; } .palette-folder input { flex: 1; min-width: 0; }
  .palette-mark { width: 14px; height: 14px; flex: none; text-align: center; line-height: 14px; font-size: 11px; opacity: 0.85; }
  .palette-texture { border-radius: 2px; opacity: 1; }
  .palette-actions { flex-wrap: wrap; }
  #topbar button.tool-toggle { border-color: var(--vscode-button-border, var(--vscode-panel-border)); }
  #topbar button.tool-toggle[aria-pressed=true] { background: var(--vscode-inputOption-activeBackground, rgba(128, 128, 128, 0.25)); color: var(--vscode-inputOption-activeForeground, inherit); outline: 1px solid var(--vscode-inputOption-activeBorder, var(--vscode-contrastActiveBorder, var(--vscode-focusBorder))); outline-offset: -1px; }
  #topbar button.map-check-chip { flex: none; border-color: var(--vscode-button-border, var(--vscode-panel-border)); font-variant-numeric: tabular-nums; }
  #topbar button.map-check-chip.over-soft, .map-check td.over-soft { color: var(--vscode-editorWarning-foreground, #cca700); }
  #topbar button.map-check-chip.over-hard, .map-check td.over-hard { color: var(--vscode-editorError-foreground, #f14c4c); }
  .map-check-badge { min-width: 16px; padding: 0 4px; border-radius: 8px; box-sizing: border-box; font-size: 11px; line-height: 16px; text-align: center; color: var(--vscode-editor-background, #fff); background: var(--vscode-editorWarning-foreground, #cca700); }
  .map-check-badge.error { background: var(--vscode-editorError-foreground, #f14c4c); }
  .map-check-findings { list-style: none; margin: 4px 0; padding: 0; }
  .map-check-findings .finding { display: flex; padding: 1px 0 1px 16px; position: relative; }
  .map-check-findings .finding::before { position: absolute; left: 2px; top: 1px; content: '\\2139'; color: var(--vscode-descriptionForeground); }
  .map-check-findings .finding.warning::before { content: '\\26A0'; color: var(--vscode-editorWarning-foreground, #cca700); }
  .map-check-findings .finding.error::before { content: '\\2716'; color: var(--vscode-editorError-foreground, #f14c4c); }
  .map-check-findings .finding.note { color: var(--vscode-descriptionForeground); }
  .map-check-findings .finding-go { all: unset; cursor: pointer; text-align: left; }
  .map-check-findings .finding-go:hover { text-decoration: underline; }
  .map-check-findings .finding-go:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
  .map-debug .debug-check { margin: 2px 0 2px 8px; }
  .map-debug .debug-check summary input { margin: 0 4px 0 0; vertical-align: middle; }
  .debug-swatch { display: inline-block; width: 10px; height: 10px; margin-right: 6px; border: 1px solid rgba(0, 0, 0, 0.6); vertical-align: middle; }
  .map-debug .debug-fix { margin: 4px 0 2px 16px; }
  #emptyMap { position: fixed; inset: 0; z-index: 60; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; background: var(--vscode-editor-background); }
  #emptyMap button { padding: 4px 14px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; cursor: pointer; }
  #emptyMap button:hover { background: var(--vscode-button-hoverBackground); }
  #emptyMap button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  #notice { position: fixed; z-index: 45; bottom: 8px; left: 50%; transform: translateX(-50%); max-width: calc(100% - 32px); padding: 6px 10px; background: var(--vscode-inputValidation-errorBackground); border: 1px solid var(--vscode-inputValidation-errorBorder); }
${SCRIPTS_PAGE_STYLES}`,
    body: `${settingsBlock}<header id="topbar" role="toolbar" aria-label="${vscode.l10n.t('Map editor')}">
  <div id="viewSwitch" role="radiogroup" aria-label="${vscode.l10n.t('View')}">
    <button type="button" id="view2d" role="radio" aria-checked="true" title="${vscode.l10n.t('Edit the map in 2D')}">2D</button>
    <button type="button" id="view3d" role="radio" aria-checked="false" tabindex="-1" title="${vscode.l10n.t('Show the map in 3D with the playground')}">3D</button>
  </div>
  <div id="layersMenu"></div>
  <span id="modeArea"><span id="toolOptions" role="group" aria-label="${vscode.l10n.t('Tool options')}" hidden></span><span id="hint" class="muted"></span><span id="modebar" hidden><button type="button" id="finishMode">${vscode.l10n.t('Finish')}</button><button type="button" id="cancelMode">${vscode.l10n.t('Cancel')}</button></span></span>
  <button type="button" id="mapCheckChip" class="map-check-chip" title="${vscode.l10n.t('Map check')}">${vscode.l10n.t('Objects —')}</button>
  <div class="panel-toggles">
    ${renderToggle('info', vscode.l10n.t('Map info'), `data-toggle="info" aria-controls="infoPanel" aria-pressed="false" aria-label="${vscode.l10n.t('Map info')}" title="${vscode.l10n.t('Map info panel')}"`)}
    ${renderToggle('objects', vscode.l10n.t('Objects'), `data-toggle="objects" aria-controls="side" aria-pressed="false" aria-label="${vscode.l10n.t('Objects')}" title="${vscode.l10n.t('Objects and playground panel')}"`)}
    ${renderToggle('overlays', vscode.l10n.t('Overlays'), `data-toggle="overlays" aria-controls="stage" aria-pressed="false" aria-label="${vscode.l10n.t('Overlays')}" title="${vscode.l10n.t('The 3D view\'s time, view and help overlays')}"`)}
    ${renderToggle('immersive', vscode.l10n.t('Immersive'), `data-toggle="immersive" aria-pressed="false" aria-label="${vscode.l10n.t('Immersive')}" title="${vscode.l10n.t('Immersive view: only the map (Z)')}"`)}
    ${renderToggle('popout', vscode.l10n.t('Pop out'), `id="popout" aria-label="${vscode.l10n.t('Pop out')}" title="${vscode.l10n.t('Open this map in its own window, with more room for the 3D view')}"`)}
  </div>
</header>
<div id="panes">
  <aside id="infoPanel" aria-label="${vscode.l10n.t('Map info')}">
    <div class="side-tabs" id="infoTabs" role="tablist" aria-label="${vscode.l10n.t('Map info panel')}" hidden>
      <button type="button" role="tab" id="tabInfo" aria-controls="info" aria-selected="false" tabindex="-1">${vscode.l10n.t('Map info')}</button>
      <button type="button" role="tab" id="tabScripts" aria-controls="scriptsTab" aria-selected="true">${vscode.l10n.t('Scripts')}</button>
    </div>
    <div id="scriptsTab" role="tabpanel" aria-labelledby="tabScripts" hidden></div>
    <section id="info"></section>
    <details id="renderStats"><summary>${vscode.l10n.t('Render statistics')}</summary><div id="renderStatsText" class="muted">${vscode.l10n.t('Shown while the 3D view is open')}</div></details>
  </aside>
  <div class="panel-handle" data-panel="info" role="separator" aria-orientation="vertical" aria-controls="infoPanel" aria-label="${vscode.l10n.t('Map info panel width')}" tabindex="0"></div>
  <main id="main">
    <div id="stage"><canvas id="terrain" width="10" height="10"></canvas><div id="terrainStatus" hidden></div></div>
    <section id="scriptDock" hidden></section>
    <section id="testDock" hidden></section>
  </main>
  <div class="panel-handle" data-panel="objects" role="separator" aria-orientation="vertical" aria-controls="side" aria-label="${vscode.l10n.t('Objects panel width')}" tabindex="0"></div>
  <aside id="side" aria-label="${vscode.l10n.t('Objects')}">
    <div class="side-tabs" role="tablist" aria-label="${vscode.l10n.t('Objects panel')}">
      <button type="button" role="tab" id="tabObjects" data-tab="objects" aria-controls="objectsTab" aria-selected="true">${vscode.l10n.t('Map')}</button>
      <button type="button" role="tab" id="tabPlayground" data-tab="playground" aria-controls="playgroundTab" aria-selected="false" tabindex="-1">${vscode.l10n.t('Playground')}</button>
      <button type="button" role="tab" id="tabScript" data-tab="script" aria-controls="scriptTab" aria-selected="false" tabindex="-1" hidden>${vscode.l10n.t('Script')}</button>
    </div>
    <div id="objectsTab" role="tabpanel" aria-labelledby="tabObjects">
      <div class="outliner-bar"><input id="filter" placeholder="${vscode.l10n.t('Filter: name, template, team')}" aria-label="${vscode.l10n.t('Filter the map\'s things by name, template or team')}"><span id="kindsMenu"></span></div>
      <div id="objects"></div>
      <div id="object"></div>
      <div class="toolbar edit-only">
        <input id="template" list="templates" placeholder="${vscode.l10n.t('Object template')}">
        <button id="placeObject" title="${vscode.l10n.t('Then click the map')}">${vscode.l10n.t('Place object')}</button>
        <button id="placeWaypoint" title="${vscode.l10n.t('Then click the map')}">${vscode.l10n.t('Place waypoint')}</button>
        <button id="placeArea" title="${vscode.l10n.t('Click the map to place points, Enter to finish')}">${vscode.l10n.t('New area')}</button>
      </div>
    </div>
    <div id="playgroundTab" role="tabpanel" aria-labelledby="tabPlayground" hidden></div>
    <div id="scriptTab" role="tabpanel" aria-labelledby="tabScript" hidden></div>
  </aside>
</div>
<button type="button" id="immersiveExit" hidden title="${vscode.l10n.t('Leave the immersive view (Z)')}">${vscode.l10n.t('Exit immersive · Z')}</button>
<div id="notice" hidden></div>
<div id="status" role="status" aria-live="polite" class="visually-hidden"></div>
<div id="createWorker" data-src="${workerUri}" hidden></div>
<datalist id="templates"></datalist><datalist id="owners"></datalist><datalist id="propertyKeys"></datalist>`,
  });
};
