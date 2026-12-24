import { l10n } from '../../core/l10n';
import { createActionMenu } from '../shared/createActionMenu';
import { createZoomControl } from '../shared/createZoomControl';
import type { RgbaImage } from '../../formats/texture/textureTools';
import type { TextureModel } from '../../formats/w3d/textureModelIndex';
import type { Vec3 } from '../../formats/w3d/w3dPose';
import { buildNormalMap, DEFAULT_NORMAL_MAP_SETTINGS, MAX_BLUR_RADIUS } from '../../game/normalMaps/buildNormalMap';
import type { HeightChannel, NormalMapSettings } from '../../game/normalMaps/buildNormalMap';
import { editNormalMap, KEEP_NORMAL_MAP } from '../../game/normalMaps/editNormalMap';
import type { NormalMapEdit } from '../../game/normalMaps/editNormalMap';
import { getNormalMapConvention } from '../../game/normalMaps/normalMapConventions';
import { element } from '../shared/element';
import { getVsCodeApi } from '../shared/vscodeApi';
import { createLightDial } from './createLightDial';
import { createModelView } from './createModelView';
import { MAX_ZOOM, MIN_ZOOM, createTextureView } from './createTextureView';
import type { TextureViewMode } from './createTextureView';
import type { FromNormalMapPage, NormalMapOpenMessage, ToNormalMapPage } from './protocol';

type ViewMode = TextureViewMode | 'model';

const vscode = getVsCodeApi<FromNormalMapPage>();
const LIVE_INTERVAL = 150;

const header = document.getElementById('header')!;
const toolbar = document.getElementById('toolbar')!;
const stage = document.getElementById('stage')!;
const controls = document.getElementById('controls')!;
const status = document.getElementById('status')!;

let light: Vec3 = [-0.45, 0.55, 0.7];
const textureView = createTextureView({
  onLightMoved: (moved) => setLight(moved),
  onZoomed: () => zoom.refresh(),
});
const zoom = createZoomControl({
  getScale: () => textureView.getZoom(),
  setScale: (scale, around) => textureView.zoomTo(scale, around),
  fit: () => textureView.zoomTo('fit'),
  isFitted: () => textureView.isFitted(),
  min: MIN_ZOOM,
  max: MAX_ZOOM,
});
const modelView = createModelView((moved) => setLight(moved));
const dial = createLightDial((moved) => setLight(moved));

let opened: NormalMapOpenMessage | undefined;
let settings: NormalMapSettings = { ...DEFAULT_NORMAL_MAP_SETTINGS };
let edit: NormalMapEdit = { ...KEEP_NORMAL_MAP };
let detail: NormalMapSettings = { ...DEFAULT_NORMAL_MAP_SETTINGS, broadShare: 0, strength: 2 };
let result: RgbaImage | undefined;
let isLive = true;
let view: ViewMode = 'lit';
let isComparing = false;
let models: TextureModel[] = [];
let modelProgress: { done: number; total: number } | undefined;
let shownModel: string | undefined;

function setLight(next: Vec3) {
  light = next;
  textureView.setLight(next);
  modelView.setLight(next);
  dial.show(next);
}

const sendLive = (() => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isWaiting = false;

  const send = () => {
    timer = undefined;
    if (isWaiting) {
      isWaiting = false;
      vscode.postMessage({ kind: 'preview', image: isLive ? result : undefined });
      timer = setTimeout(send, LIVE_INTERVAL);
    }
  };
  return () => {
    isWaiting = true;
    if (!timer) {
      send();
    }
  };
})();

let frame = 0;
const update = () => {
  frame ||= requestAnimationFrame(() => {
    frame = 0;
    if (!opened) {
      return;
    }
    const convention = getNormalMapConvention(opened.target.kind);
    const started = performance.now();

    if (opened.mode === 'create') {
      result = buildNormalMap(opened.source, settings, convention);
    } else {
      const detailMap =
        opened.diffuse && edit.detailAmount > 0
          ? buildNormalMap(opened.diffuse, { ...detail, wraps: settings.wraps, flipGreen: false }, convention)
          : undefined;

      result = editNormalMap(opened.source, { ...edit, detail: detailMap }, convention);
    }
    textureView.setResult(result, convention);
    modelView.setResult(result);
    status.textContent = l10n.t('{0}×{1}, built in {2} ms', result.width, result.height, Math.round(performance.now() - started));
    sendLive();
  });
};

const addRow = (label: string, input: HTMLElement, title?: string, shown?: HTMLElement) => {
  const row = element('label', undefined, 'row');

  row.append(element('span', label), input, ...(shown ? [shown] : []));
  if (title) {
    row.title = title;
  }
  controls.append(row);
  return row;
};

const addRange = (
  label: string,
  [min, max, step]: [number, number, number],
  value: number,
  onChange: (value: number) => void,
  title?: string,
) => {
  const input = element('input');
  const shown = element('output', String(value));

  Object.assign(input, { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
  input.oninput = () => {
    shown.textContent = input.value;
    onChange(Number(input.value));
    update();
  };
  return addRow(label, input, title, shown);
};

const addCheckbox = (label: string, value: boolean, onChange: (value: boolean) => void, title?: string) => {
  const input = element('input');

  input.type = 'checkbox';
  input.checked = value;
  input.onchange = () => {
    onChange(input.checked);
    update();
  };
  return addRow(label, input, title);
};

const addHeightChoice = (value: HeightChannel, onChange: (value: HeightChannel) => void) => {
  const select = element('select');
  const choices: [HeightChannel, string][] = [
    ['luminance', l10n.t('Brightness')],
    ['red', l10n.t('Red')],
    ['green', l10n.t('Green')],
    ['blue', l10n.t('Blue')],
    ['alpha', l10n.t('Alpha')],
  ];

  select.append(...choices.map(([id, text]) => Object.assign(element('option', text), { value: id, selected: id === value })));
  select.onchange = () => {
    onChange(select.value as HeightChannel);
    update();
  };
  return addRow(l10n.t('Height from'), select);
};

const addHeading = (text: string) => controls.append(element('h4', text));

const describeTarget = ({ target }: NormalMapOpenMessage): string =>
  target.kind === 'terrain'
    ? l10n.t('Saved as {0}. The terrain reads red and green as the normal, green pointing up the image, rebuilds its z, and takes blue as the mask of the sun\'s highlight; alpha is unused.', target.gamePath)
    : l10n.t('Saved as {0}. NormalMapped.fx reads red, green and blue as the normal, green pointing down the image, scaled by the material\'s BumpScale; alpha is unused.', target.gamePath);

const describeUnused = ({ target }: NormalMapOpenMessage): string | undefined =>
  target.unused === 'notNormalMapped'
    ? l10n.t('This mesh\'s material is not NormalMapped.fx, so a normal map alone changes nothing in the game: the material has to be NormalMapped.fx and name the file in its NormalMap.')
    : target.unused === 'unnamed'
      ? l10n.t('No material is known to name this file: a model draws it only where a NormalMapped.fx material names it in its NormalMap.')
      : undefined;

const buildControls = (message: NormalMapOpenMessage) => {
  const convention = getNormalMapConvention(message.target.kind);
  const greenTitle = convention.greenUp
    ? l10n.t('The terrain reads green as pointing up the image; flip it for a map made the other way.')
    : l10n.t('NormalMapped.fx reads green as pointing down the image (the Direct3D way); flip it for a map made the other way.');

  controls.replaceChildren();
  if (message.mode === 'create') {
    addHeading(l10n.t('Height'));
    addHeightChoice(settings.heightFrom, (value) => (settings.heightFrom = value));
    addCheckbox(l10n.t('Invert height'), settings.invertHeight, (value) => (settings.invertHeight = value), l10n.t('Dark is high instead of bright'));
    addHeading(l10n.t('Shape'));
    addRange(l10n.t('Strength'), [0, 20, 0.1], settings.strength, (value) => (settings.strength = value), l10n.t('How far the slopes tilt the surface'));
    addRange(l10n.t('Fine blur'), [0, 16, 1], settings.fineRadius, (value) => (settings.fineRadius = value), l10n.t('Pixels the fine shapes are smoothed over; 0 keeps every texel\'s detail'));
    addRange(l10n.t('Broad blur'), [1, MAX_BLUR_RADIUS, 1], settings.broadRadius, (value) => (settings.broadRadius = value), l10n.t('Pixels the broad shapes are smoothed over'));
    addRange(l10n.t('Broad share'), [0, 1, 0.05], settings.broadShare, (value) => (settings.broadShare = value), l10n.t('How much of the height is the broad shapes; the rest is the fine'));
    addHeading(l10n.t('Channels'));
    addCheckbox(l10n.t('Flip green'), settings.flipGreen, (value) => (settings.flipGreen = value), greenTitle);
    if (!convention.blueIsNormal) {
      addRange(l10n.t('Highlight mask'), [0, 1, 0.01], settings.specular, (value) => (settings.specular = value), l10n.t('Blue: how much of the sun\'s highlight the ground takes; the shipped maps carry 0.98'));
    }
  } else {
    addHeading(l10n.t('Normal map'));
    addRange(l10n.t('Strength'), [0, 4, 0.05], edit.strength, (value) => (edit.strength = value), l10n.t('What the tilt of every normal is multiplied by, renormalised'));
    addCheckbox(l10n.t('Flip green'), edit.flipGreen, (value) => (edit.flipGreen = value), greenTitle);
    addHeading(message.diffuseName ? l10n.t('Detail from {0}', message.diffuseName) : l10n.t('Detail from the diffuse'));
    if (message.diffuse) {
      addRange(l10n.t('Detail amount'), [0, 1, 0.05], edit.detailAmount, (value) => (edit.detailAmount = value), l10n.t('How much of the detail built from the diffuse is laid over the normal map'));
      addHeightChoice(detail.heightFrom, (value) => (detail.heightFrom = value));
      addCheckbox(l10n.t('Invert height'), detail.invertHeight, (value) => (detail.invertHeight = value), l10n.t('Dark is high instead of bright'));
      addRange(l10n.t('Detail strength'), [0, 20, 0.1], detail.strength, (value) => (detail.strength = value));
      addRange(l10n.t('Detail blur'), [0, 16, 1], detail.fineRadius, (value) => (detail.fineRadius = value));
    } else {
      controls.append(element('p', l10n.t('No diffuse texture was found for this normal map, so no detail can be built from it.'), 'note'));
    }
  }
  addHeading(l10n.t('Edges'));
  addCheckbox(l10n.t('Wrap at the edges'), settings.wraps, (value) => (settings.wraps = value), l10n.t('The texture tiles: its edges read the opposite edge, so the result tiles without a seam'));
};

const buildHeader = (message: NormalMapOpenMessage) => {
  const unused = describeUnused(message);
  const reset = () => {
    settings = { ...DEFAULT_NORMAL_MAP_SETTINGS };
    edit = { ...KEEP_NORMAL_MAP };
    detail = { ...DEFAULT_NORMAL_MAP_SETTINGS, broadShare: 0, strength: 2 };
    buildControls(message);
    update();
  };

  const target = describeTarget(message);
  const heading = element('h3', message.mode === 'create' ? l10n.t('Normal map from {0}', message.name) : l10n.t('Edit normal map {0}', message.name));
  const about = element('span', 'ⓘ', 'about');
  const actions = element('div', undefined, 'actions');
  const title = element('div', undefined, 'title');
  const viewMenu = createActionMenu(l10n.t('View'), l10n.t('What the editor shows besides itself'), () => [
    {
      label: l10n.t('Show in open previews'),
      title: l10n.t('Draw the unsaved result in every open model preview, object preview and map 3D view that uses this texture'),
      isChecked: isLive,
      keepsOpen: true,
      onSelect: () => {
        isLive = !isLive;
        sendLive();
      },
    },
  ]);
  const saveMenu = createActionMenu(l10n.t('Save'), l10n.t('Save the result into a mod, or start over'), () => [
    { label: l10n.t('Save to Mod…'), isDisabled: !result, onSelect: () => result && vscode.postMessage({ kind: 'save', image: result }) },
    { label: l10n.t('Reset settings'), isSeparated: true, onSelect: reset },
  ]);

  about.title = target;
  about.setAttribute('aria-label', target);
  about.tabIndex = 0;
  heading.append(' ', about);
  saveMenu.button.classList.add('save');
  actions.append(viewMenu.element, saveMenu.element);
  title.append(heading, actions);
  header.replaceChildren(title, ...(unused ? [element('p', unused, 'warning')] : []));
};

const describeModelUse = ({ file, isTexture, isNormalMap, normalMaps }: TextureModel): string =>
  isNormalMap
    ? l10n.t('{0} (normal map)', file)
    : isTexture && normalMaps.length
      ? l10n.t('{0} (normal-mapped)', file)
      : l10n.t('{0} (not normal-mapped)', file);

const pickFirstModel = (): string | undefined =>
  opened?.model ??
  (models.find((model) => (opened?.mode === 'edit' ? model.isNormalMap : model.normalMaps.length > 0)) ?? models[0])?.file;

const modelChoice = element('select', undefined, 'model-choice');
const modelState = element('span', undefined, 'model-state');

modelChoice.title = l10n.t('The model the Model view shows, among those that draw this texture');
modelChoice.onchange = () => requestModel(modelChoice.value);

function requestModel(file: string | undefined) {
  if (!file || file === shownModel) {
    return;
  }
  shownModel = file;
  modelChoice.value = file;
  modelView.showNotice(l10n.t('Loading {0}…', file));
  vscode.postMessage({ kind: 'showModel', file });
}

const listModels = () => {
  const files = [...new Set([...(opened?.model ? [opened.model] : []), ...models.map((model) => model.file)])];

  modelChoice.replaceChildren(
    ...files.map((file) => {
      const model = models.find((each) => each.file === file);

      return Object.assign(element('option', model ? describeModelUse(model) : file), { value: file, selected: file === shownModel });
    }),
  );
  modelChoice.hidden = !files.length;
  modelState.textContent = modelProgress
    ? l10n.t('Reading models {0}/{1}…', modelProgress.done, modelProgress.total)
    : files.length
      ? ''
      : l10n.t('No model in the load order draws this texture');
  if (view === 'model' && !shownModel) {
    requestModel(pickFirstModel());
  }
};

const viewButtons = new Map<ViewMode, HTMLButtonElement>();
const compareButton = element('button', l10n.t('Compare'));
const tileButton = element('button', l10n.t('Tile 2×2'));
const panelButton = element('button', l10n.t('Controls'));

const showView = (next: ViewMode) => {
  view = next;
  viewButtons.forEach((button, mode) => button.setAttribute('aria-pressed', String(mode === next)));
  textureView.element.hidden = next === 'model';
  modelView.element.hidden = next !== 'model';
  dial.element.hidden = next !== 'lit' && next !== 'model';
  compareButton.disabled = next === 'texture' || next === 'model';
  for (const each of [tileButton, zoom.element]) {
    each.hidden = next === 'model';
  }
  modelChoice.parentElement!.hidden = next !== 'model';
  if (next === 'model') {
    requestModel(shownModel ?? pickFirstModel());
    listModels();
  } else {
    textureView.setMode(next);
    showLabels();
  }
};

const showLabels = () => {
  if (!opened) {
    return;
  }
  if (view === 'normalMap') {
    textureView.setLabels(opened.mode === 'create' ? l10n.t('Diffuse') : l10n.t('Before'), l10n.t('Result'));
  } else {
    textureView.setLabels(opened.mode === 'create' ? l10n.t('Without normal map') : l10n.t('Before'), opened.mode === 'create' ? l10n.t('With normal map') : l10n.t('After'));
  }
};

const buildToolbar = () => {
  const views = element('span', undefined, 'group');
  const choices: [ViewMode, string, string][] = [
    ['texture', l10n.t('Texture'), l10n.t('The diffuse texture (1)')],
    ['normalMap', l10n.t('Normal map'), l10n.t('The normal map as its channels hold it (2)')],
    ['lit', l10n.t('Lit'), l10n.t('The diffuse lit by the normal map: drag to move the light, right-drag to pan (3)')],
    ['model', l10n.t('Model'), l10n.t('A model that draws this texture, the result on its material: Shift+drag moves the light (4)')],
  ];

  for (const [mode, text, title] of choices) {
    const button = element('button', text);

    button.title = title;
    button.onclick = () => showView(mode);
    viewButtons.set(mode, button);
    views.append(button);
  }
  compareButton.title = l10n.t('A wipe over the view: the before on its left, the result on its right (C)');
  compareButton.onclick = () => {
    isComparing = !isComparing;
    compareButton.setAttribute('aria-pressed', String(isComparing));
    textureView.setComparing(isComparing);
  };
  compareButton.setAttribute('aria-pressed', 'false');

  let isTiled = false;

  tileButton.title = l10n.t('Repeat the texture 2×2 to show its seams');
  tileButton.setAttribute('aria-pressed', 'false');
  tileButton.onclick = () => {
    isTiled = !isTiled;
    tileButton.setAttribute('aria-pressed', String(isTiled));
    textureView.setTiled(isTiled);
  };

  const modelGroup = element('span', undefined, 'group');

  modelGroup.append(modelChoice, modelState);
  panelButton.title = l10n.t('Show or hide the controls');
  panelButton.setAttribute('aria-pressed', 'true');
  panelButton.onclick = () => {
    const isOpen = controls.hidden;

    controls.hidden = !isOpen;
    panelButton.setAttribute('aria-pressed', String(isOpen));
  };
  toolbar.replaceChildren(views, compareButton, zoom.element, tileButton, modelGroup, panelButton);
};

window.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement | null;

  if (event.ctrlKey || event.metaKey || event.altKey || (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName))) {
    return;
  }
  const mode = (['texture', 'normalMap', 'lit', 'model'] as const)[Number(event.key) - 1];

  if (mode && !viewButtons.get(mode)?.disabled) {
    showView(mode);
  } else if (event.key.toLowerCase() === 'c' && !compareButton.disabled) {
    compareButton.click();
  }
});

buildToolbar();
stage.append(textureView.element, modelView.element, dial.element);
dial.show(light);
textureView.setLight(light);
if (!textureView.isDrawn) {
  status.textContent = l10n.t('This machine draws no WebGL, so the views stay blank.');
}

window.addEventListener('message', ({ data }: MessageEvent<ToNormalMapPage>) => {
  if (data.kind === 'open') {
    opened = data;
    settings = { ...DEFAULT_NORMAL_MAP_SETTINGS };
    const diffuse = data.mode === 'create' ? data.source : data.diffuse;

    textureView.setDiffuse(diffuse);
    textureView.setBefore(data.mode === 'edit' ? data.source : undefined, data.mode === 'create');
    viewButtons.get('texture')!.disabled = !diffuse;
    viewButtons.get('texture')!.title = diffuse ? l10n.t('The diffuse texture (1)') : l10n.t('No diffuse texture is known for this normal map');
    buildHeader(data);
    buildControls(data);
    showView(data.model ? 'model' : 'lit');
    update();
  } else if (data.kind === 'saved') {
    const save = header.querySelector<HTMLButtonElement>('button.save');

    if (save) {
      save.disabled = false;
    }
    status.textContent = data.message;
    status.classList.toggle('error', !data.isWritten);
  } else if (data.kind === 'models') {
    models = data.models;
    modelProgress = data.progress;
    listModels();
  } else if (data.kind === 'model' && data.file === shownModel) {
    if (data.target && opened) {
      opened = { ...opened, target: data.target };
      buildHeader(opened);
      sendLive();
    }
    modelView.showModel(data);
    modelView.showNotice(
      data.isDrawn
        ? ''
        : l10n.t('No material of {0} draws {1} as its normal map, so a normal map changes nothing on it in the game; it is shown as it is.', data.file, data.stem),
    );
  } else if (data.kind === 'modelError' && data.file === shownModel) {
    modelView.showNotice(data.message);
  }
});

vscode.postMessage({ kind: 'ready' });
