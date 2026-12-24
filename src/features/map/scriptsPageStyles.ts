export const SCRIPTS_PAGE_STYLES = `
  #scriptsTab { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 0 6px; }
  #scriptsTab[hidden], #scriptDock[hidden], #infoTabs[hidden] { display: none; }
  #scriptTab { flex: 1; min-height: 0; overflow: auto; padding: 0 10px 10px; }
  #scriptTab[hidden] { display: none; }
  .script-list { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 4px; padding-top: 6px; }
  .script-list input[type=search] { width: 100%; box-sizing: border-box; min-height: 24px; }
  .script-controls { display: flex; gap: 4px; align-items: center; }
  .script-controls select { flex: 1; min-width: 0; min-height: 24px; }
  .script-controls .check-menu-button, .script-button, .script-problems-button, .script-chip { font: inherit; min-height: 24px; min-width: 24px; padding: 0 8px; white-space: nowrap; cursor: pointer; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; }
  .script-button:disabled { opacity: 0.4; cursor: default; }
  .script-button:focus-visible, .script-problems-button:focus-visible, .script-chip:focus-visible, .script-link:focus-visible, .script-line:focus-visible, .script-dock-row:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  body:not(.width-wide) .script-word { display: none; }
  #modeArea:has(.script-button) { min-width: auto; }
  #toolOptions:has(> .script-button) { flex: none; }
  #modeArea:has(.script-button) #hint { contain: inline-size; }
  body:not(.width-wide) #topbar:has(.script-button) .panel-toggles .label { display: none; }
  .script-chips { display: flex; gap: 4px; flex-wrap: wrap; } .script-chips:empty { display: none; }
  .script-count { font-size: 0.9em; opacity: 0.85; }
  .script-tree { flex: 1; min-height: 0; overflow: auto; position: relative; outline: none; }
  .script-tree:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .script-tree-spacer { position: relative; }
  .script-row { position: absolute; left: 0; right: 0; box-sizing: border-box; padding-right: 6px; display: flex; flex-direction: column; justify-content: center; cursor: pointer; overflow: hidden; }
  .script-row-line { display: flex; align-items: center; gap: 4px; min-width: 0; }
  .script-fold { flex: none; width: 14px; text-align: center; opacity: 0.8; }
  .script-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .script-row.player { font-weight: 600; }
  .script-row.off .script-name { opacity: 0.55; }
  .script-row:hover { background: var(--vscode-list-hoverBackground); }
  .script-row[aria-selected=true] { background: var(--vscode-list-inactiveSelectionBackground); color: var(--vscode-list-inactiveSelectionForeground, inherit); }
  .script-tree:focus .script-row[aria-selected=true] { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
  .script-tree:focus .script-row.cursor { outline: 1px solid var(--vscode-list-focusOutline, var(--vscode-focusBorder)); outline-offset: -1px; }
  .script-where { font-size: 0.85em; opacity: 0.75; overflow: hidden; text-overflow: ellipsis; }
  .script-row .script-where { padding-left: 18px; white-space: nowrap; }
  .script-badge { flex: none; font-size: 0.85em; padding: 0 6px; border-radius: 8px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .script-badge.error { background: transparent; color: var(--vscode-editorError-foreground); }
  .script-badge.warning { background: transparent; color: var(--vscode-editorWarning-foreground); }
  button.script-link { font: inherit; padding: 0; border: 0; background: transparent; cursor: pointer; color: var(--vscode-textLink-foreground); text-align: left; }
  button.script-link:hover { text-decoration: underline; }
  button.script-value { font-weight: 600; text-decoration: underline dashed; text-underline-offset: 3px; }
  .script-value { overflow-wrap: anywhere; }
  .script-empty-value { color: var(--vscode-editorError-foreground); border: 1px solid currentColor; border-radius: 3px; padding: 0 4px; }
  .script-count-line button { margin-left: 2px; }
  .script-view h3 { margin: 6px 0 2px; overflow-wrap: anywhere; }
  .script-nav { display: flex; align-items: center; gap: 4px; margin-top: 6px; }
  .script-nav-gap { flex: 1; }
  body.width-wide .script-all { display: none; }
  .script-flags { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: 6px 0; }
  .script-on { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; }
  .script-sentence { line-height: 1.6; }
  .script-card { border: 1px solid var(--vscode-panel-border); border-radius: 4px; padding: 4px 6px; margin: 8px 0; }
  .script-card.when { border-left: 3px solid var(--vscode-editorWarning-foreground, #cca700); }
  .script-card.then { border-left: 3px solid var(--vscode-testing-iconPassed, #73c991); }
  .script-card.otherwise { border-left: 3px solid var(--vscode-descriptionForeground); }
  .script-card h4, .script-card > summary { margin: 2px 0; font-size: 0.9em; font-weight: 600; text-transform: uppercase; }
  .script-hint { margin-left: 8px; font-weight: normal; text-transform: none; opacity: 0.7; }
  .script-or.boxed { border: 1px dashed var(--vscode-panel-border); border-radius: 3px; padding: 0 4px; margin: 4px 0; }
  .script-or-label { font-size: 0.85em; font-weight: 600; text-transform: uppercase; margin-top: 2px; }
  .script-line { margin: 4px 0; padding: 4px 6px; border: 1px solid transparent; border-radius: 3px; background: var(--vscode-editorWidget-background, rgba(128, 128, 128, 0.1)); cursor: pointer; }
  .script-line.selected { border-color: var(--vscode-focusBorder); }
  .script-line.disabled .script-line-text { opacity: 0.55; }
  .script-line .script-badge { margin-left: 6px; }
  .script-sound { padding: 0 4px; margin-left: 4px; cursor: pointer; }
  .script-detail { margin-top: 4px; font-size: 0.95em; overflow-wrap: anywhere; }
  .script-detail code { font-size: 0.85em; opacity: 0.8; }
  .script-problem-list { list-style: none; margin: 6px 0; padding: 0; }
  .script-problem-list li { margin: 2px 0; }
  .script-problem-list li.error { color: var(--vscode-editorError-foreground); }
  .script-problem-list li.warning { color: var(--vscode-editorWarning-foreground); }
  .script-pick { cursor: pointer; }
  .script-comment { font-size: 0.9em; opacity: 0.85; white-space: pre-wrap; }
  .script-uses { margin: 4px 0 4px 8px; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; }
  .script-use-heading { font-size: 0.85em; font-weight: 600; margin-top: 4px; }
  .script-used { margin: 2px 0; }
  #scriptDock { flex: none; height: clamp(120px, 28vh, 320px); display: flex; flex-direction: column; border-top: 1px solid var(--vscode-panel-border); background: var(--vscode-panel-background, var(--vscode-editor-background)); }
  .script-dock-head { display: flex; align-items: center; gap: 12px; padding: 2px 8px; }
  .script-dock-head label { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; }
  .script-dock-list { flex: 1; overflow: auto; padding: 0 4px 4px; }
  .script-dock-row { display: flex; gap: 8px; width: 100%; min-height: 24px; align-items: center; text-align: left; font: inherit; padding: 0 4px; cursor: pointer; color: var(--vscode-foreground); background: transparent; border: 0; }
  .script-dock-row:hover { background: var(--vscode-list-hoverBackground); }
  .script-dock-row span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .script-dock-row .script-where { margin-left: auto; flex: 0 1 45%; text-align: right; }
  .script-dock-icon { flex: none; width: 1.4em; }
  .script-dock-row.error .script-dock-icon { color: var(--vscode-editorError-foreground); }
  .script-dock-row.warning .script-dock-icon { color: var(--vscode-editorWarning-foreground); }
  body.immersive #scriptDock, body.immersive #testDock { display: none; }
  #testDock { flex: none; height: clamp(180px, 34vh, 320px); resize: vertical; display: flex; flex-direction: column; min-height: 0; border-top: 1px solid var(--vscode-panel-border); background: var(--vscode-panel-background, var(--vscode-editor-background)); }
  #testDock[hidden], .test-banner[hidden], .test-panel[hidden], .test-problems[hidden], .test-chip[hidden], .test-condition-row[hidden], .test-why[hidden] { display: none; }
  .test-transport, .test-units { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 3px 6px; }
  .test-units select { max-width: 220px; }
  .test-transport select, .test-units select, .test-panel select, .test-table input { width: auto; min-height: 24px; }
  .test-gap { flex: 1; }
  .test-clock { min-width: 3.5em; text-align: center; font-variant-numeric: tabular-nums; }
  .test-banner { display: flex; align-items: center; gap: 8px; padding: 2px 8px; border: 1px solid var(--vscode-editorWarning-foreground); }
  .test-tabs { display: flex; gap: 4px; padding: 0 6px; border-bottom: 1px solid var(--vscode-panel-border); }
  .test-tab { font: inherit; min-height: 24px; padding: 2px 8px; cursor: pointer; color: var(--vscode-foreground); background: transparent; border: 0; border-bottom: 2px solid transparent; }
  .test-tab[aria-selected=true] { border-bottom-color: var(--vscode-focusBorder); font-weight: 600; }
  .test-panel, .test-problems { flex: 1; min-height: 0; overflow: auto; padding: 2px 8px; }
  .test-problems { display: flex; flex-direction: column; }
  .test-log, .test-overrides { list-style: none; margin: 4px 0; padding: 0; }
  .test-log-line { padding: 2px 0; }
  .test-log-head, .test-override { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
  .test-override { padding: 2px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  .test-override-text { flex: 1 1 200px; overflow-wrap: anywhere; }
  .test-log-time { min-width: 3em; opacity: 0.7; font-variant-numeric: tabular-nums; }
.test-log-sounds { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding-left: 3.6em; }
.test-presented { padding: 2px 8px; border-bottom: 1px solid var(--vscode-panel-border); }
.test-presented.over { font-weight: 600; }
.test-health { width: 5em; }
  .test-log-why, .test-log-did, .test-log-skipped { padding-left: 3.6em; overflow-wrap: anywhere; }
  .test-log-why { opacity: 0.8; }
  .test-log-skipped { color: var(--vscode-editorWarning-foreground); }
  .test-log-line.forced > .test-log-head { color: var(--vscode-charts-orange, #d18616); }
  .test-table td, .test-table th { padding: 1px 8px 1px 0; text-align: left; font-weight: normal; }
  .test-table input { width: 80px; }
  .test-chip { font: inherit; font-size: 0.85em; padding: 0 6px; min-height: 18px; border-radius: 9px; color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); border: 1px solid transparent; }
  button.test-chip { min-height: 24px; cursor: pointer; }
  .script-options .test-chip { align-self: center; line-height: 18px; white-space: nowrap; }
  .test-chip.holds { color: var(--vscode-testing-iconPassed, #73c991); background: transparent; border-color: currentColor; }
  .test-chip.forced, .script-badge.forced { color: var(--vscode-charts-orange, #d18616); background: transparent; border: 1px dashed currentColor; }
  .script-badge.ran { color: var(--vscode-testing-iconPassed, #73c991); background: transparent; }
  .test-condition { margin-top: 4px; cursor: default; }
  .test-condition-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin: 2px 0; }
  .test-switch { display: inline-flex; flex-wrap: wrap; border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 3px; }
  .test-switch-button { font: inherit; min-height: 24px; min-width: 40px; padding: 0 8px; cursor: pointer; color: var(--vscode-foreground); background: transparent; border: 0; }
  .test-switch-button[aria-checked=true] { color: var(--vscode-inputOption-activeForeground, inherit); background: var(--vscode-inputOption-activeBackground, rgba(128, 128, 128, 0.35)); outline: 1px solid var(--vscode-inputOption-activeBorder, var(--vscode-focusBorder)); outline-offset: -1px; }
  .test-switch-button:focus-visible, .test-tab:focus-visible { outline: 2px solid var(--vscode-focusBorder); outline-offset: -2px; }
  .script-line.forced, .test-why-item.forced { border: 1px dashed var(--vscode-charts-orange, #d18616); }
  .script-line.skipped .script-line-text { text-decoration: line-through; opacity: 0.7; }
  .script-line.skipped { border: 1px dashed var(--vscode-panel-border); }
  .test-why-title { font-weight: 600; margin: 4px 0; }
  .test-why-item { border: 1px solid var(--vscode-panel-border); border-radius: 3px; padding: 3px 6px; margin: 3px 0; }
  .test-why-item.fails { border-left: 3px solid var(--vscode-editorError-foreground); }
  .test-why-item.passes { border-left: 3px solid var(--vscode-testing-iconPassed, #73c991); }
  .script-test-note { margin: 4px 0; padding: 4px 6px; border: 1px solid var(--vscode-editorWarning-foreground); border-radius: 3px; }
  .script-test-note[hidden] { display: none; }
  body.vscode-high-contrast .script-row[aria-selected=true], body.vscode-high-contrast .script-line.selected { outline: 1px solid var(--vscode-contrastActiveBorder); }
  .script-options { display: inline-flex; gap: 4px; }
  .script-create { display: flex; gap: 4px; } .script-create[hidden] { display: none; }
  .script-create .script-button { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .script-row.drop-before { box-shadow: inset 0 2px var(--vscode-focusBorder); }
  .script-row.drop-after { box-shadow: inset 0 -2px var(--vscode-focusBorder); }
  .script-row.drop-inside { background: var(--vscode-list-dropBackground, var(--vscode-list-hoverBackground)); }
  .script-name-button { font: inherit; padding: 0; border: 0; background: transparent; color: inherit; cursor: text; text-align: left; overflow-wrap: anywhere; }
  .script-name-button:hover { text-decoration: underline dotted; }
  .script-rename { font: inherit; width: 100%; box-sizing: border-box; }
  .script-view select, .script-view input, .script-view textarea, .script-popover input, .script-popover select, .script-popover textarea { font: inherit; box-sizing: border-box; min-height: 24px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); }
  .script-view input[type=checkbox] { min-height: 0; }
  .script-chip-value { font: inherit; font-weight: 600; padding: 0 4px; min-height: 22px; cursor: pointer; color: var(--vscode-textLink-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 3px; overflow-wrap: anywhere; text-align: left; }
  .script-chip-value.missing { color: var(--vscode-editorError-foreground); border-color: currentColor; }
  button.script-go { margin-left: 2px; min-width: 20px; min-height: 20px; }
  button.script-more { float: right; min-width: 24px; min-height: 24px; text-align: center; }
  .script-chip-value:focus-visible, .script-choice:focus-visible, .script-name-button:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
  .script-field { display: flex; flex-direction: column; gap: 2px; margin: 4px 0; }
  .script-warning { color: var(--vscode-editorWarning-foreground); font-size: 0.9em; margin: 4px 0; }
  .script-popover { position: fixed; z-index: 1000; width: 320px; max-width: calc(100vw - 8px); max-height: min(440px, calc(100vh - 8px)); box-sizing: border-box; display: flex; flex-direction: column; gap: 4px; padding: 8px; overflow: hidden; color: var(--vscode-editorWidget-foreground, var(--vscode-foreground)); background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border)); border-radius: 4px; box-shadow: 0 2px 8px var(--vscode-widget-shadow, transparent); }
  .script-popover.wide { width: 420px; }
  .script-popover-title { font-weight: 600; }
  .script-choices { display: flex; flex-direction: column; overflow: hidden auto; min-height: 0; flex: 0 1 auto; }
  .script-view .script-choices { max-height: 220px; }
  .script-choice-row { display: flex; align-items: center; gap: 4px; }
  .script-choice { font: inherit; display: flex; justify-content: space-between; gap: 8px; align-items: baseline; flex: 1 0 auto; min-height: 24px; padding: 2px 6px; text-align: left; cursor: pointer; color: inherit; background: transparent; border: 0; }
  .script-choice:hover, .script-choice:focus, .script-choice[aria-selected=true], .script-choice[aria-checked=true] { background: var(--vscode-list-hoverBackground); }
  .script-choice[aria-checked=true]::before { content: '✓'; }
  .script-call-help { border-top: 1px solid var(--vscode-panel-border); padding-top: 4px; font-size: 0.9em; max-height: 110px; overflow: auto; flex: none; }
  .script-popover-actions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
  .script-form { display: flex; gap: 4px; align-items: center; } .script-form.column { flex-direction: column; align-items: stretch; }
  .script-form input[type=number] { width: 90px; }
  .script-banner { position: fixed; z-index: 25; top: 40px; left: 50%; transform: translateX(-50%); display: flex; gap: 8px; align-items: center; max-width: calc(100vw - 16px); padding: 4px 10px; color: var(--vscode-notifications-foreground, var(--vscode-foreground)); background: var(--vscode-notifications-background, var(--vscode-editorWidget-background)); border: 1px solid var(--vscode-focusBorder); border-radius: 4px; }
  .script-recipe-choice { flex-direction: column; align-items: flex-start; gap: 0; margin: 2px 0; border: 1px solid var(--vscode-panel-border); width: 100%; }
  .script-question { margin: 6px 0; padding: 4px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  .script-question-text { font-weight: 600; margin-bottom: 4px; }
  .script-question.open > .script-choice { width: 100%; }
  .script-answer { display: flex; justify-content: space-between; gap: 8px; }
  .script-units { list-style: none; padding: 0; margin: 4px 0; }
  .script-units li { display: flex; gap: 6px; align-items: center; justify-content: space-between; }
  .script-units input[type=number] { width: 60px; }
  .script-choice { min-width: 0; overflow: hidden; }
  .script-choice { overflow-wrap: anywhere; flex-shrink: 0; }
  .script-choice > .script-where { flex: 0 1 auto; min-width: 0; white-space: nowrap; }
  .menu { position: fixed; z-index: 20; min-width: 190px; max-height: calc(100vh - 8px); overflow: auto; padding: 4px 0; color: var(--vscode-menu-foreground, var(--vscode-foreground)); background: var(--vscode-menu-background, var(--vscode-editorWidget-background, Canvas)); border: 1px solid var(--vscode-menu-border, var(--vscode-widget-border, var(--vscode-panel-border))); border-radius: 5px; box-shadow: 0 2px 8px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.35)); outline: none; }
  .menu .menu-item { display: grid; grid-template-columns: 16px 1fr auto; gap: 4px; align-items: center; width: 100%; padding: 3px 12px 3px 6px; color: inherit; background: transparent; border-radius: 0; text-align: left; white-space: nowrap; }
  .menu .menu-item:hover:not(:disabled), .menu .menu-item:focus { color: var(--vscode-menu-selectionForeground, inherit); background: var(--vscode-menu-selectionBackground, var(--vscode-list-activeSelectionBackground)); outline: none; }
  .menu .menu-item:disabled { opacity: 0.45; cursor: default; }
  .menu-check { text-align: center; }
  .menu-key { margin-left: 24px; opacity: 0.7; }
  .menu-separator { height: 1px; margin: 4px 0; background: var(--vscode-menu-separatorBackground, var(--vscode-panel-border)); }
  .menu-heading { padding: 4px 12px 1px 26px; font-size: 0.85em; opacity: 0.65; }
  .menu { z-index: 1000; }
  .menu .menu-item { font: inherit; border: 0; cursor: pointer; min-height: 24px; }
  .script-recipe-choice > .script-where { white-space: normal; flex: none; }
`;
