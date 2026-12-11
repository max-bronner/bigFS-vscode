import { l10n } from '../../core/l10n';
import type { RgbaImage } from '../../formats/texture/textureTools';
import { measureWrapSeams } from '../../game/textureEditing/measureWrapSeams';
import type { TextureOperation } from '../../game/textureEditing/runTextureOperation';
import { element } from '../shared/element';
import { getVsCodeApi } from '../shared/vscodeApi';
import { createAdjustTool } from './createAdjustTool';
import { createEditHistory } from './createEditHistory';
import type { EditHistory } from './createEditHistory';
import { createLightingTool } from './createLightingTool';
import { createMatchTool } from './createMatchTool';
import { createOperationRunner } from './createOperationRunner';
import { createSeamlessTool } from './createSeamlessTool';
import { createSizeTool } from './createSizeTool';
import { createTileView } from './createTileView';
import type { TileViewSettings, ViewMode } from './createTileView';
import type { FromTextureEditorPage, ToTextureEditorPage } from './protocol';
import type { TextureTool, ToolHost } from './textureTool';

const PREVIEW_DELAY = 150;
const MAX_ZOOM = 16;

const vscode = getVsCodeApi<FromTextureEditorPage>();
const root = document.getElementById('editor')!;
const runner = createOperationRunner(root.dataset.worker);
const view = createTileView({ mode: 'tiles', tiles: 2, isOffset: false, showSeams: false, channels: 'rgb', zoom: 0 });
const state = {
  name: '',
  format: '',
  history: undefined as EditHistory | undefined,
  preview: undefined as RgbaImage | undefined,
  showsOriginal: false,
  error: '',
};
let previewTimer: ReturnType<typeof setTimeout> | undefined;

const createBarButton = (text: string, title: string, onClick: () => void): HTMLButtonElement => {
  const button = element('button', text);

  button.type = 'button';
  button.title = title;
  button.onclick = onClick;
  return button;
};

const undoButton = createBarButton(l10n.t('Undo'), l10n.t('Undo the last edit (Ctrl+Z)'), () => step('undo'));
const redoButton = createBarButton(l10n.t('Redo'), l10n.t('Redo the edit undone (Ctrl+Y)'), () => step('redo'));
const modeButtons: [ViewMode, number, HTMLButtonElement][] = [
  ['tiles', 1, createBarButton('1×1', l10n.t('The texture once'), () => setView({ mode: 'tiles', tiles: 1 }))],
  ['tiles', 2, createBarButton('2×2', l10n.t('The texture repeated two by two'), () => setView({ mode: 'tiles', tiles: 2 }))],
  ['tiles', 3, createBarButton('3×3', l10n.t('The texture repeated three by three'), () => setView({ mode: 'tiles', tiles: 3 }))],
  ['afar', 8, createBarButton(l10n.t('From Afar'), l10n.t('The texture repeated eight by eight and shown small, as a field of it looks from the camera: a repeat that shows here shows in the game'), () => setView({ mode: 'afar' }))],
  ['blend', 0, createBarButton(l10n.t('Blend'), l10n.t('The texture meeting the reference picked in the Match tab with a soft edge one cell wide, at the game’s scale of 64 texture pixels a cell, as terrain blends on a map'), () => setView({ mode: 'blend' }))],
];
const offsetButton = createBarButton(l10n.t('Half Offset'), l10n.t('Show the texture wrapped by half its size, so its seams lie in the middle'), () => setView({ isOffset: !view.settings.isOffset }));
const seamsButton = createBarButton(l10n.t('Seams'), l10n.t('Light up in red where neighbouring pixels differ far more than usual, which a seam does'), () => setView({ showSeams: !view.settings.showSeams }));
const channelSelect = element('select');
const fitButton = createBarButton(l10n.t('Fit'), l10n.t('Fit the view'), () => setView({ zoom: 0 }));
const actualButton = createBarButton('100%', l10n.t('One screen pixel a texture pixel'), () => setView({ zoom: 1 }));
const zoomOut = createBarButton('−', l10n.t('Zoom out'), () => setView({ zoom: Math.max(1 / MAX_ZOOM, view.getScale() / 2) }));
const zoomIn = createBarButton('+', l10n.t('Zoom in'), () => setView({ zoom: Math.min(MAX_ZOOM, view.getScale() * 2) }));
const originalButton = createBarButton(l10n.t('Original'), l10n.t('Show the texture without the preview, to compare'), () => {
  state.showsOriginal = !state.showsOriginal;
  redraw();
});
const saveButton = createBarButton(l10n.t('Save'), l10n.t('Write the texture in its own format (Ctrl+S); a texture the game ships is written into a mod you pick'), () => vscode.postMessage({ kind: 'save' }));
const saveAsButton = createBarButton(l10n.t('Save As…'), l10n.t('Write the texture to another file, as TGA, DDS or PNG'), () => vscode.postMessage({ kind: 'saveAs' }));
const status = element('span', undefined, 'status');
const busy = element('span', l10n.t('Working…'), 'busy');
const problem = element('span', undefined, 'problem');

for (const [value, label] of [
  ['rgb', l10n.t('RGB')],
  ['rgba', l10n.t('RGBA')],
  ['alpha', l10n.t('Alpha')],
] as const) {
  const option = element('option', label);

  option.value = value;
  channelSelect.append(option);
}
channelSelect.title = l10n.t('Channels shown');
channelSelect.onchange = () => setView({ channels: channelSelect.value as TileViewSettings['channels'] });

const toolHost: ToolHost = {
  onChange: () => schedulePreview(),
  applyNow: (operation) => void applyOperation(operation),
};
const matchTool = createMatchTool(toolHost, () => vscode.postMessage({ kind: 'addReference' }), () => redraw());
const tools: TextureTool[] = [createSeamlessTool(toolHost), createLightingTool(toolHost), matchTool, createAdjustTool(toolHost), createSizeTool(toolHost)];
let activeTool = tools[0];
const tabs = element('div', undefined, 'tabs');
const toolArea = element('div', undefined, 'tool-area');
const previewButton = createBarButton(l10n.t('Preview'), l10n.t('Show what the tab’s settings do to the texture; changing a setting shows it again'), () => schedulePreview(0));
const applyButton = createBarButton(l10n.t('Apply'), l10n.t('Make the preview part of the texture, as an undo step'), () => applyPreview());
const resetButton = createBarButton(l10n.t('Reset'), l10n.t('Put the controls back and drop the preview'), () => {
  activeTool.reset();
  schedulePreview(0);
});
const tabButtons = tools.map((tool) => {
  const button = createBarButton(tool.title, tool.title, () => selectTool(tool));

  button.setAttribute('role', 'tab');
  button.dataset.tool = tool.id;
  return button;
});

tabs.setAttribute('role', 'tablist');
tabs.append(...tabButtons);
const footer = element('div', undefined, 'tool-footer');

footer.append(previewButton, applyButton, resetButton, busy);
const side = element('aside', undefined, 'side');

side.append(tabs, toolArea, footer);
const topbar = element('header', undefined, 'topbar');
const group = (...children: HTMLElement[]) => {
  const span = element('span', undefined, 'group');

  span.append(...children);
  return span;
};

undoButton.id = 'undo';
redoButton.id = 'redo';
saveButton.id = 'save';
applyButton.id = 'apply';
previewButton.id = 'preview';
offsetButton.id = 'offset';
seamsButton.id = 'seams';
originalButton.id = 'original';
topbar.append(
  group(undoButton, redoButton),
  group(...modeButtons.map(([, , button]) => button)),
  group(offsetButton, seamsButton, channelSelect),
  group(fitButton, actualButton, zoomOut, zoomIn),
  group(originalButton),
  problem,
  group(saveButton, saveAsButton),
);
const body = element('div', undefined, 'body');

body.append(view.element, side);
root.append(topbar, body, status);

const getShown = (): RgbaImage | undefined => (state.showsOriginal ? undefined : state.preview) ?? state.history?.current;

const formatRatio = (step: number, inside: number) => (inside > 0 ? (step / inside).toFixed(1) : '–');

const describeShown = (image: RgbaImage): string => {
  const seams = measureWrapSeams(image);
  const parts = [
    state.name,
    state.format,
    `${image.width}×${image.height}`,
    l10n.t('seams {0}× across, {1}× down the usual step between pixels', formatRatio(seams.across, seams.inside), formatRatio(seams.down, seams.inside)),
  ];

  if (state.preview && !state.showsOriginal) {
    parts.push(l10n.t('preview, not applied'));
  }
  if (state.history?.isDirty) {
    parts.push(l10n.t('unsaved'));
  }
  return parts.join(' · ');
};

const redraw = () => {
  const shown = getShown();
  const partner = matchTool.getBlendPartner();
  const { settings } = view;

  for (const [mode, tiles, button] of modeButtons) {
    button.setAttribute('aria-pressed', String(settings.mode === mode && (mode !== 'tiles' || settings.tiles === tiles)));
  }
  modeButtons[4][2].disabled = !partner;
  offsetButton.setAttribute('aria-pressed', String(settings.isOffset));
  seamsButton.setAttribute('aria-pressed', String(settings.showSeams));
  originalButton.setAttribute('aria-pressed', String(state.showsOriginal));
  originalButton.disabled = !state.preview;
  fitButton.setAttribute('aria-pressed', String(settings.zoom === 0));
  actualButton.setAttribute('aria-pressed', String(settings.zoom === 1));
  undoButton.disabled = !state.history?.canUndo;
  redoButton.disabled = !state.history?.canRedo;
  applyButton.disabled = !state.preview;
  previewButton.disabled = !state.history || !activeTool.getOperation();
  saveButton.disabled = !state.history;
  saveAsButton.disabled = !state.history;
  busy.hidden = !runner.isBusy;
  problem.textContent = state.error;
  for (const button of tabButtons) {
    button.setAttribute('aria-selected', String(button.dataset.tool === activeTool.id));
  }
  if (shown) {
    view.show(shown, settings.mode === 'blend' ? partner?.image : undefined);
    status.textContent = describeShown(shown);
  }
};

const setView = (changed: Partial<TileViewSettings>) => {
  view.set(changed);
  redraw();
};

const schedulePreview = (delay = PREVIEW_DELAY) => {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => void runPreview(), delay);
};

const runPreview = async () => {
  const history = state.history;
  const operation = activeTool.getOperation();

  if (!history || !operation) {
    state.preview = undefined;
    redraw();
    return;
  }
  const running = runner.run(history.current, operation);

  redraw();
  try {
    const image = await running;

    if (image && state.history === history) {
      state.preview = image;
      state.error = '';
    }
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
  }
  redraw();
};

const announceEdit = () => {
  if (state.history) {
    vscode.postMessage({ kind: 'edited', image: state.history.current, isDirty: state.history.isDirty });
  }
};

const commit = (image: RgbaImage) => {
  state.history!.push(image);
  state.preview = undefined;
  state.showsOriginal = false;
  for (const tool of tools) {
    tool.setImage(image);
  }
  announceEdit();
  redraw();
};

const applyPreview = () => {
  if (state.preview && state.history) {
    activeTool.reset();
    commit(state.preview);
  }
};

const applyOperation = async (operation: TextureOperation) => {
  const history = state.history;

  if (!history) {
    return;
  }
  const running = runner.run(history.current, operation);

  redraw();
  try {
    const image = await running;

    if (image && state.history === history) {
      commit(image);
    }
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
    redraw();
  }
};

const step = (direction: 'undo' | 'redo') => {
  const history = state.history;

  if (!history || (direction === 'undo' ? !history.canUndo : !history.canRedo)) {
    return;
  }
  history[direction]();
  state.preview = undefined;
  for (const tool of tools) {
    tool.setImage(history.current);
  }
  announceEdit();
  redraw();
};

const selectTool = (tool: TextureTool, isPicked = true) => {
  clearTimeout(previewTimer);
  activeTool = tool;
  toolArea.replaceChildren(tool.element);
  state.preview = undefined;
  redraw();
  if (isPicked) {
    schedulePreview(0);
  }
};

window.addEventListener('keydown', (event) => {
  const isField = event.target instanceof HTMLInputElement && event.target.type !== 'range' && event.target.type !== 'checkbox';

  if (!(event.ctrlKey || event.metaKey) || isField) {
    return;
  }
  const key = event.key.toLowerCase();

  if (key === 'z' || key === 'y') {
    event.preventDefault();
    step(key === 'y' || event.shiftKey ? 'redo' : 'undo');
  } else if (key === 's') {
    event.preventDefault();
    vscode.postMessage({ kind: event.shiftKey ? 'saveAs' : 'save' });
  }
});

window.addEventListener('message', ({ data }: MessageEvent<ToTextureEditorPage>) => {
  switch (data.kind) {
    case 'open': {
      state.name = data.name;
      state.format = data.format;
      state.history = createEditHistory(data.image);
      state.preview = undefined;
      state.error = '';
      for (const tool of tools) {
        tool.setImage(data.image);
      }
      for (const reference of data.references) {
        matchTool.addReference(reference);
      }
      selectTool(activeTool, false);
      break;
    }
    case 'reference':
      matchTool.addReference(data.reference);
      break;
    case 'saved':
      state.name = data.name;
      state.format = data.format;
      state.history?.markSaved();
      redraw();
      break;
    case 'error':
      state.error = data.message;
      redraw();
      break;
  }
});

toolArea.replaceChildren(activeTool.element);
redraw();
vscode.postMessage({ kind: 'ready' });
