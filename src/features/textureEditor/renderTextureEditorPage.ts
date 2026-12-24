import type * as vscode from 'vscode';
import { getPageBundleOptions } from '../../platform/webview/pageBundle';
import { renderWebviewPage } from '../../platform/webview/webviewPage';

export const renderTextureEditorPage = (webview: vscode.Webview, extensionUri: vscode.Uri): string => {
  const bundle = getPageBundleOptions(extensionUri, webview, 'textureEditor');
  const [workerUri] = getPageBundleOptions(extensionUri, webview, 'textureEditorWorker').scriptFiles;

  return renderWebviewPage({
    ...bundle,
    allow: { ...bundle.allow, connect: webview.cspSource, worker: 'blob:' },
    style: `
body { margin: 0; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); height: 100vh; overflow: hidden; }
[hidden] { display: none !important; }
#editor { display: flex; flex-direction: column; height: 100vh; }
button { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: 1px solid transparent; padding: 2px 8px; border-radius: 2px; font: inherit; cursor: pointer; min-height: 24px; }
button:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
button:disabled { opacity: 0.45; cursor: default; }
button[aria-pressed=true], button[aria-selected=true], button[aria-pressed=true]:hover:not(:disabled), button[aria-selected=true]:hover:not(:disabled) { background: var(--vscode-inputOption-activeBackground, rgba(128, 128, 128, 0.3)); outline: 1px solid var(--vscode-inputOption-activeBorder, var(--vscode-focusBorder)); outline-offset: -1px; }
button:focus-visible, select:focus-visible, input:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
#apply, #save { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
#apply:hover:not(:disabled), #save:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
select { color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, transparent); font: inherit; min-height: 24px; }
.topbar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border); }
.group { display: inline-flex; gap: 2px; align-items: center; }
.problem { color: var(--vscode-errorForeground); flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.body { flex: 1 1 auto; min-height: 0; display: flex; }
.view { flex: 1 1 auto; min-width: 0; overflow: auto; display: flex; align-items: safe center; justify-content: safe center; padding: 12px; box-sizing: border-box; }
.view.checker { background: repeating-conic-gradient(#808080 0 25%, #a8a8a8 0 50%) 0 0 / 16px 16px; }
.view-canvas { flex: none; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4); }
canvas.pixelated { image-rendering: pixelated; }
.side { flex: none; width: 300px; display: flex; flex-direction: column; border-left: 1px solid var(--vscode-panel-border); background: var(--vscode-sideBar-background, transparent); }
.tabs { display: flex; gap: 2px; padding: 6px; border-bottom: 1px solid var(--vscode-panel-border); }
.tabs button { flex: 1 1 auto; padding: 2px 4px; white-space: nowrap; }
.tool-area { flex: 0 1 auto; overflow: auto; padding: 8px 10px; }
.tool { display: flex; flex-direction: column; gap: 8px; }
.tool h3 { margin: 6px 0 0; font-size: inherit; font-weight: 600; }
.hint { margin: 0; opacity: 0.8; line-height: 1.4; }
.slider, .field { display: grid; grid-template-columns: 90px 1fr 52px; align-items: center; gap: 6px; }
.field { grid-template-columns: 90px 1fr; }
.slider output { text-align: right; font-variant-numeric: tabular-nums; }
.check { display: flex; align-items: center; gap: 6px; }
.tool-actions { display: flex; gap: 4px; }
.references { display: flex; flex-direction: column; gap: 4px; }
.reference { display: flex; align-items: center; gap: 6px; }
.reference .name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.thumbnail { width: 32px; height: 32px; flex: none; }
.tool-footer { display: flex; align-items: center; gap: 4px; padding: 6px 10px; border-top: 1px solid var(--vscode-panel-border); border-bottom: 1px solid var(--vscode-panel-border); }
.busy { opacity: 0.8; margin-left: auto; }
.status { flex: none; padding: 3px 8px; border-top: 1px solid var(--vscode-panel-border); opacity: 0.85; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`,
    body: `<div id="editor" data-worker="${workerUri}"></div>`,
  });
};
