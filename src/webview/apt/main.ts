import { pageSoundPlayer } from '../shared/pageSoundPlayer';
import { showNotice } from '../shared/noticeBar';
import { onEngineRestart, showEngine } from './enginePanel';
import { keepAnswers } from './engineState';
import { setGameText } from './gameText';
import { movieArrived, storeTextures } from './movieLoads';
import { byId, escapeHtml } from './dom';
import { markSelected, onCharacterSelect, showList } from './characterList';
import { attachMenu, openMenu } from '../shared/popupMenu';
import type { MenuEntry } from '../shared/popupMenu';
import { getSideTab, showSideTab } from './sideTabs';
import { showScript } from './blocks/scriptBlock';
import { GO_TO_FRAME, showDetails } from './details';
import { send } from './send';
import { getVsCodeApi } from '../shared/vscodeApi';
import { scriptSaved } from './blocks/scriptBlock';
import { installBlockStyles } from './blocks/blockStyles';
import type { FromPage, ToPage } from './protocol';
import { showAtlas } from './atlas';
import { showDrawing } from './drawingPanel';
import './gadgets';
import { mappedImagesArrived } from './mappedSurfaces';
import { renderObjectArrived } from './view3dSurface';
import { suggestionsArrived } from './suggestingInput';
import { showIntegrity } from './integrity';
import { nudge } from './edit';
import { absoluteOf } from './placement';
import { apply, invert } from './scene';
import './geometry';
import {
  copySelection,
  cutSelection,
  deleteSelection,
  duplicateSelection,
  itemMenu,
  onSelectionChange,
  pasteItems,
} from './itemCommands';
import { attachItemKeys } from './itemKeys';
import './stageSelection';
import { findTargetTimeline, onStagePick, setSelection } from './selection';
import { pathChain } from './focus';
import { isTimeline } from './instance';
import { openAddFromMovie } from './addFromMovieDialog';
import { openAddImage } from './addImageDialog';
import { closeDialog, isDialogOpen } from './dialog';
import { cancelPlacement } from './placeTool';
import { placeExisting } from './placeExisting';
import { findFreeDepth, showInspector, updateInspector } from './inspector';
import { refreshContextBar, showContextBar } from './contextBar';
import { openFind, onFindCharacter, scriptTextsArrived } from './findPalette';
import { movieExportsArrived, movieListArrived } from './importPicker';
import { showLayers } from './layersPanel';
import { showSymbolPlace } from './symbolUses';
import { enterPath, goBack, setNavigationHost } from './navigation';
import { closePicker, isPickerOpen } from './picker';
import { setUpLeftTabs } from './sideTabs';
import { forgetUsedBy, onUsedBy, usedByArrived } from './usedBy';
import { markPlayhead, setOnion, showTimeline } from './timelinePanel';
import {
  currentPlayer,
  goToFrame,
  play,
  playFrom,
  pointAt,
  remeasure,
  onStageEnter,
  render,
  restart,
  setInspectorView,
  view,
} from './stage';
import { SPEEDS } from './protocol';
import type { AptToolbar } from './protocol';
import { TOOLBAR_SECTION, TOOLBAR_SETTINGS } from './toolbarSettings';
import { createPreviewSettings, readKeptSettings } from '../shared/createPreviewSettings';
import { state } from './state';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';

const vscode = getVsCodeApi<FromPage>();
const toolbarSettings = createPreviewSettings(readKeptSettings(), (settings) =>
  vscode.postMessage({ kind: 'keepSettings', settings }),
).section(TOOLBAR_SECTION, TOOLBAR_SETTINGS);

const showPanels = () => {
  showInspector();
  showDrawing();
  showAtlas();
  showTimeline();
  showContextBar();
  showLayers();
};

const frameInput = byId<HTMLInputElement>('frame');
const zoomSelect = byId<HTMLSelectElement>('zoom');
const playFromSelect = byId<HTMLSelectElement>('play-from');

playFromSelect.onchange = () => {
  if (playFromSelect.value !== '') {
    playFrom(Number(playFromSelect.value));
    showPanels();
  }
  playFromSelect.value = '';
};

onEngineRestart(() => {
  restart();
  goToFrame(0);
  showPanels();
  showDetails();
  render();
});

const select = (id: number) => {
  cancelPlacement();
  state.selected = id;
  state.frame = 0;
  state.entered = undefined;
  state.showUses = false;
  state.hidden.clear();
  state.locked.clear();
  restart();
  showPlayFrom();
  showPanels();
  markSelected();
  showDetails();
  render();
};

const showPlayFrom = () => {
  const root = currentPlayer().root;

  playFromSelect.replaceChildren(
    new Option(l10n.t('Play from…'), ''),
    new Option(l10n.t('frame 0'), '0'),
    ...currentPlayer()
      .labels(root)
      .map(
        ({ label, frame }) =>
          new Option(l10n.t('{0} (frame {1})', label, frame), String(frame)),
      ),
  );
};

onCharacterSelect(select);

const goTo = (frame: number) => {
  goToFrame(frame);
  showDetails();
  render();
};

const step = (by: number) => {
  play(false);
  goTo(state.frame + by);
};

type Switch = 'origin' | 'boxes' | 'masks' | 'scripts' | 'interact' | 'wireframe';

const SWITCHES: Switch[] = ['origin', 'boxes', 'masks', 'scripts', 'interact', 'wireframe'];

const inspectButton = byId('mode-inspect');
const interactButton = byId('mode-interact');
const scriptsButton = byId('scripts');
const overlaysButton = byId<HTMLButtonElement>('overlays');

const showSwitches = () => {
  const overlays = [view.origin, view.boxes, !view.masks, view.wireframe, view.onion > 0].filter(Boolean).length;

  inspectButton.setAttribute('aria-pressed', String(!view.interact));
  interactButton.setAttribute('aria-pressed', String(view.interact));
  scriptsButton.setAttribute('aria-pressed', String(!view.scripts));
  overlaysButton.textContent = overlays ? l10n.t('Overlays ({0})', overlays) : l10n.t('Overlays');
};

const keepToolbar = () => {
  const toolbar: AptToolbar = {
    zoom: zoomSelect.value,
    speed: view.speed,
    origin: view.origin,
    boxes: view.boxes,
    masks: view.masks,
    scripts: view.scripts,
    interact: view.interact,
    wireframe: view.wireframe,
  };

  for (const key of Object.keys(toolbar) as (keyof AptToolbar)[]) {
    toolbarSettings.set(key, toolbar[key]);
  }
};

const toggle = (key: Switch) => {
  view[key] = !view[key];
  showSwitches();
  keepToolbar();
  if (key === 'masks') {
    remeasure();
  }
  if (key === 'scripts' || key === 'interact') {
    const inspected = state.inspected;

    restart();
    state.inspected = inspected;
    goToFrame(state.frame);
    if (key === 'interact' && view.interact && !view.playing) {
      play(true);
    }
    showPanels();
  }
  render();
};

const stage = byId<HTMLCanvasElement>('stage');

stage.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types.includes('application/x-apt-character')) {
    event.preventDefault();
  }
});
stage.addEventListener('drop', (event) => {
  const id = Number(event.dataTransfer?.getData('application/x-apt-character'));
  const target = findTargetTimeline(currentPlayer());

  event.preventDefault();
  if (!Number.isInteger(id) || !target) {
    return;
  }

  const depth = findFreeDepth(target);

  state.inspected = `${target.path}/${depth}`;
  send({
    kind: 'placeObject',
    timeline: target.id,
    frame: target.frame,
    depth,
    character: id,
    translate: apply(invert(absoluteOf(target)), pointAt(event)),
  });
});

zoomSelect.onchange = () => {
  keepToolbar();
  render();
};
frameInput.oninput = () => goTo(Number(frameInput.value));
byId('play').onclick = () => play(!view.playing);
byId('back').onclick = () => step(-1);
byId('forward').onclick = () => step(1);
const speedSelect = byId<HTMLSelectElement>('speed');
const setSpeed = (speed: number) => {
  view.speed = speed;
  speedSelect.value = String(speed);
};

speedSelect.onchange = () => {
  setSpeed(Number(speedSelect.value));
  keepToolbar();
};
const stepSpeed = (by: number) => {
  const at = SPEEDS.indexOf(view.speed);

  setSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, at + by))]);
  keepToolbar();
};
inspectButton.onclick = () => view.interact && toggle('interact');
interactButton.onclick = () => !view.interact && toggle('interact');
scriptsButton.onclick = () => toggle('scripts');

const changeOnion = (frames: number) => {
  setOnion(frames);
  showSwitches();
};

const overlayEntries = (): MenuEntry[] => [
  { label: l10n.t('Origin'), key: 'O', checked: view.origin, title: l10n.t('The shown character\'s 0, 0'), run: () => toggle('origin') },
  { label: l10n.t('Boxes'), key: 'B', checked: view.boxes, title: l10n.t('The bounds of what is drawn'), run: () => toggle('boxes') },
  {
    label: l10n.t('Show Masks'),
    key: 'M',
    checked: !view.masks,
    title: l10n.t('Draw everything, what a clip mask hides faintly, with the masks outlined; off draws the masks applied, as the game does'),
    run: () => toggle('masks'),
  },
  {
    label: l10n.t('Wireframe'),
    key: 'W',
    checked: view.wireframe,
    title: l10n.t('Draw the triangles of what is picked; a shape\'s vertices can then be dragged'),
    run: () => toggle('wireframe'),
  },
  'separator',
  { heading: l10n.t('Onion skin (N steps through)') },
  ...[0, 1, 2, 3].map((frames) => ({
    label: frames ? `±${formatCount(frames, l10n.t('Frame'), l10n.t('Frames'))}` : l10n.t('Off'),
    title: l10n.t('Frames either side of the shown one, drawn faintly while paused'),
    checked: view.onion === frames,
    run: () => changeOnion(frames),
  })),
];

attachMenu(overlaysButton, overlayEntries);
attachMenu(byId<HTMLButtonElement>('add'), () => [
  { label: l10n.t('Image…'), title: l10n.t('A picture file, or a part of a texture, drawn on the stage'), run: openAddImage },
  { label: l10n.t('From another movie…'), title: l10n.t('Any character of another movie, imported and placed'), run: openAddFromMovie },
  { label: l10n.t('Character of this movie…'), title: l10n.t('Place one this movie has'), run: () => placeExisting() },
]);

const applyToolbar = () => {
  const toolbar = toolbarSettings.values;

  zoomSelect.value = toolbar.zoom;
  setSpeed(toolbar.speed);
  for (const key of SWITCHES) {
    view[key] = toolbar[key];
  }
  showSwitches();
};
setInspectorView(() => {
  if (state.inspected !== undefined && getSideTab() === 'details') {
    showSideTab('inspector');
  }
  showPanels();
}, () => {
  updateInspector();
  markPlayhead();
  showContextBar();
  showLayers();
});
setNavigationHost({
  refresh: () => {
    if (state.inspected !== undefined && getSideTab() === 'details') {
      showSideTab('inspector');
    }
    showPanels();
  },
  showCharacter: (id) => {
    select(id);
    showList();
  },
  inspectMode: () => view.interact && toggle('interact'),
});
onStageEnter(enterPath);
onSelectionChange(showPanels);
onStagePick(() => {
  if (state.inspected !== undefined && getSideTab() === 'details') {
    showSideTab('inspector');
  }
  showPanels();
  render();
});
onFindCharacter((id) => {
  select(id);
  showList();
});
onUsedBy(() => {
  refreshContextBar();
  showInspector();
  showDetails();
});
setUpLeftTabs((name) => (name === 'layers' ? showLayers() : showList()));
byId('find').onclick = () => openFind();
window.addEventListener('resize', () => state.movie && render());
window.addEventListener(GO_TO_FRAME, (event) => {
  play(false);
  goTo((event as CustomEvent<number>).detail);
  showTimeline();
});

const keepNestedFrames = (): (() => void) => {
  const paths = [state.entered, state.inspected].flatMap((path) => (path ? pathChain(path).slice(1, -1) : []));
  const all = [...new Set(state.entered ? [...paths, state.entered] : paths)];
  const frames = all.flatMap((path) => {
    const instance = state.movie ? currentPlayer().find(path) : undefined;

    return instance && isTimeline(instance) && instance.frame ? [{ path, frame: instance.frame }] : [];
  });

  return () => {
    for (const { path, frame } of frames.sort((a, b) => a.path.length - b.path.length)) {
      const instance = currentPlayer().find(path);

      if (instance && frame < instance.frames.length) {
        currentPlayer().goTo(instance, frame, false);
      }
    }
  };
};

attachItemKeys(document, {
  isWorking: () => !!state.movie && !view.interact && !isPickerOpen() && !isDialogOpen(),
  selectedText: () => window.getSelection()?.toString() ?? '',
  copy: copySelection,
  cut: cutSelection,
  paste: pasteItems,
  delete: deleteSelection,
  duplicate: duplicateSelection,
  openMenu: (event) => openMenu(itemMenu(), { x: event.clientX, y: event.clientY }, stage),
});

document.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement;

  if (event.defaultPrevented) {
    return;
  }
  if (state.movie && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'p') {
    event.preventDefault();
    openFind();
    return;
  }
  if (event.key === 'Escape' && state.movie && !isPickerOpen() && !isDialogOpen() && !['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) && !target.closest('#details, .bk-popup, .menu')) {
    event.preventDefault();
    goBack();
    return;
  }

  if (
    !state.movie ||
    isPickerOpen() ||
    isDialogOpen() ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
    target.closest('#details, #layers, .bk-popup, .menu')
  ) {
    return;
  }

  const actions: Record<string, () => void> = {
    ' ': () => play(!view.playing),
    ArrowLeft: () => nudge(event.shiftKey ? -10 : -1, 0) || step(-1),
    ArrowRight: () => nudge(event.shiftKey ? 10 : 1, 0) || step(1),
    ArrowUp: () => void nudge(0, event.shiftKey ? -10 : -1),
    ArrowDown: () => void nudge(0, event.shiftKey ? 10 : 1),
    ',': () => step(-1),
    '.': () => step(1),
    o: () => toggle('origin'),
    b: () => toggle('boxes'),
    m: () => toggle('masks'),
    s: () => toggle('scripts'),
    i: () => toggle('interact'),
    w: () => toggle('wireframe'),
    '[': () => stepSpeed(-1),
    ']': () => stepSpeed(1),
    n: () => changeOnion((view.onion + 1) % 4),
  };
  const action = actions[event.key];

  if (action) {
    event.preventDefault();
    action();
  }
});

window.addEventListener('message', ({ data }: MessageEvent<ToPage>) => {
  switch (data.kind) {
    case 'movie': {
      const isFirst = !state.movie;
      const restoreNested = keepNestedFrames();

      state.movie = data.movie;
      setGameText(data.texts);
      if (data.answers) {
        keepAnswers(data.answers);
      }
      for (const [key, imported] of Object.entries(data.library)) {
        state.library.set(key, imported);
      }
      storeTextures(data.textures);
      byId('summary').textContent = data.summary;
      if (isFirst) {
        applyToolbar();
      }
      if (isFirst || !data.movie.characters[state.selected]) {
        state.selected = 0;
        state.frame = 0;
      }

      const inspected = state.inspected;

      forgetUsedBy();
      closePicker();
      closeDialog();
      cancelPlacement();
      restart();
      state.inspected = inspected;
      goToFrame(state.frame);
      restoreNested();
      showPlayFrom();
      showPanels();
      showList();
      showDetails();
      render();
      refreshContextBar();
      if (isFirst) {
        play(true);
      }
      break;
    }
    case 'selectDepths': {
      const target = findTargetTimeline(currentPlayer());

      if (target) {
        setSelection(data.depths.map((depth) => `${target.path}/${depth}`));
        showSideTab('inspector');
        showPanels();
        render();
      }
      break;
    }
    case 'clipboard':
      state.clipboard = { items: data.items, script: data.script };
      if (state.movie) {
        showDetails();
        showInspector();
      }
      break;
    case 'movieList':
      movieListArrived(data.names);
      break;
    case 'movieExports':
      movieExportsArrived(data.name, data.exports);
      break;
    case 'usedBy':
      usedByArrived(data.movie, data.name, data.importers);
      break;
    case 'scriptTexts':
      scriptTextsArrived(data.blocks);
      break;
    case 'find':
      if (state.movie) {
        openFind();
      }
      break;
    case 'movieLoaded':
      movieArrived(data);
      render();
      break;
    case 'renderObject':
      renderObjectArrived(data);
      break;
    case 'suggestions':
      suggestionsArrived(data);
      break;
    case 'mappedImages':
      mappedImagesArrived(data);
      break;
    case 'select':
      showList();
      if (data.place) {
        select(0);
        showSymbolPlace(data.place);
      } else {
        select(data.character);
      }
      break;
    case 'progress': {
      const progress = byId('progress');

      progress.textContent = data.text;
      progress.hidden = !data.text;
      break;
    }
    case 'integrity':
      showIntegrity(data.problems, (character) => {
        showList();
        select(character);
      });
      break;
    case 'script':
      showScript(data);
      break;
    case 'scriptSaved': {
      scriptSaved(data.previous, data.block);
      break;
    }
    case 'sound':
      void pageSoundPlayer.receive(data);
      break;
    case 'notice':
      showNotice(data.message);
      break;
    case 'error':
      document.body.innerHTML =
        '<p class="error">Cannot open this movie: ' +
        escapeHtml(data.message) +
        '</p>';
      break;
  }
});

installBlockStyles();
showSwitches();
showEngine();
vscode.postMessage({ kind: 'ready' });
