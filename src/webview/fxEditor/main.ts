import { l10n } from '../../core/l10n';
import { createActionMenu } from '../shared/createActionMenu';
import { createOptionMenu, isInOpenOptionMenu } from '../shared/createOptionMenu';
import { element } from '../shared/element';
import { followPointer } from '../shared/followPointer';
import { pageSoundPlayer } from '../shared/pageSoundPlayer';
import { listAddChoices } from './addMenu';
import { renderInspector } from './inspector';
import { createExplorerView } from './explorerView';
import { createEffectGallery } from './effectGallery';
import { createLayerMenu } from './layerMenu';
import { createNodesView } from './nodesView';
import type { AddAction } from './nodesView';
import { createOutlineView } from './outlineView';
import { edit, editorSettings, emit, findDefinition, on, post, select, state } from './page';
import { createPreview, previewDefinitions, showEffect, showModel, setEmitterMoving, watchEmitterMoving } from './preview';
import { createPreviewCorner } from './previewCorner';
import type { ToFxEditorPage } from './protocol';
import { mountTextureCreator } from './textureCreator';
import { createTimeline, drawTimeline, refreshTimeline } from './timeline';
import { onThemeChange } from '../shared/readCanvasTheme';

const app = document.getElementById('app')!;
const toolbar = element('div', undefined, 'fx-toolbar');
const body = element('div', undefined, 'fx-body');
const structure = element('div', undefined, 'fx-structure');
const splitter = element('div', undefined, 'fx-splitter');
const previewColumn = element('div', undefined, 'fx-preview');
const inspector = element('div', undefined, 'fx-inspector');
const timelineRoot = element('div', undefined, 'fx-timeline');
const status = element('div', undefined, 'fx-status');

inspector.setAttribute('aria-label', l10n.t('Inspector'));
body.append(structure, splitter, previewColumn, inspector);

const columns = element('div', undefined, 'fx-columns');
const explorerColumn = element('div', undefined, 'fx-explorer');

columns.append(explorerColumn, body);
app.append(toolbar, columns, timelineRoot, status);

const modes = element('div', undefined, 'fx-modes');
const outlineMode = element('button', l10n.t('Outline'));
const nodesMode = element('button', l10n.t('Nodes'));

modes.setAttribute('role', 'group');
modes.setAttribute('aria-label', l10n.t('Mode'));
outlineMode.title = l10n.t('The effect as a tree, in file order');
nodesMode.title = l10n.t('The effect as a plane of definitions and the wires between them');
modes.append(outlineMode, nodesMode);

const outline = createOutlineView(structure, () => gallery.open());

const explorer = createExplorerView(explorerColumn);
const explorerToggle = element('button', l10n.t('Explorer'));

explorerToggle.title = l10n.t('Show or hide the list of all effects');

let isListed = false;
const showExplorer = () => {
  const isShown = editorSettings.values.explorer;

  explorerColumn.hidden = !isShown;
  explorerToggle.setAttribute('aria-pressed', String(isShown));
  if (isShown && !isListed) {
    isListed = true;
    post({ kind: 'listEffects' });
  }
};

explorerToggle.addEventListener('click', () => {
  editorSettings.set('explorer', !editorSettings.values.explorer);
  showExplorer();
});

let isGalleryShown = false;
const gallery = createEffectGallery(
  columns,
  () => previewColumn.getBoundingClientRect().left - columns.getBoundingClientRect().left,
  (isShown) => {
    isGalleryShown = isShown;
    showMode();
  },
);
const newEffect = element('button', l10n.t('+ New effect'), 'fx-new');

newEffect.title = l10n.t('Make a new effect from a template, a copy or nothing');
newEffect.addEventListener('click', () => gallery.open());

const layerMenu = createLayerMenu();

let followedModule: { definition: string; slot: string } | undefined;

const runAddChoice = (choice: AddAction) => {
  if (choice.action === 'newEffect') {
    gallery.open();
    return;
  }
  if (choice.action.kind === 'addModule') {
    followedModule = { definition: choice.action.definition, slot: choice.action.slot };
  }
  edit(choice.action);
};

const addMenu = createOptionMenu({
  label: l10n.t('Add'),
  title: l10n.t('Add a nugget, a module or a new system where the selection is'),
  className: 'add-menu',
  onOpen: () => {
    const definition = findDefinition(state.selection?.definition ?? state.effect?.root);
    const choices = listAddChoices(definition, state.selection?.block);

    addMenu.panel.replaceChildren(
      ...choices.map((choice) => {
        if ('heading' in choice) {
          return element('div', choice.heading, 'add-heading');
        }

        const item = element('button', choice.label, 'add-item');

        item.type = 'button';
        if (choice.title) {
          item.title = choice.title;
        }
        item.addEventListener('click', () => {
          addMenu.close();
          runAddChoice(choice);
        });
        return item;
      }),
    );
  },
});

const viewMenu = createOptionMenu({ label: l10n.t('View'), title: l10n.t('What the preview shows: grid, model, counts') });
const addCheck = (text: string, title: string, isChecked: boolean, onChange: (isChecked: boolean) => void) => {
  const row = element('div', undefined, 'option-menu-row');
  const label = element('label');
  const box = element('input');

  box.type = 'checkbox';
  box.checked = isChecked;
  box.addEventListener('change', () => onChange(box.checked));
  label.title = title;
  label.append(box, text);
  row.append(label);
  viewMenu.panel.append(row);
  return box;
};

addCheck(l10n.t('Particle counts'), l10n.t('Show systems, particles and their peak over the preview'), editorSettings.values.stats, (isChecked) => editorSettings.set('stats', isChecked));

const movingCheck = addCheck(
  l10n.t('Moving emitter'),
  l10n.t('Fly the effect round a circle, as a projectile carries a trail'),
  false,
  setEmitterMoving,
);

watchEmitterMoving((isMoving) => (movingCheck.checked = isMoving));

const modelRow = element('div', undefined, 'option-menu-row');
const modelButton = element('button', l10n.t('On a model…'));

modelButton.title = l10n.t('Show the effect on a model');
modelButton.addEventListener('click', () => {
  viewMenu.close();
  post({ kind: 'pickModel' });
});
modelRow.append(modelButton);
viewMenu.panel.append(modelRow);
const cornerCheck = addCheck(
  l10n.t('Preview as corner view'),
  l10n.t('In Nodes mode, show the preview as a small view in a corner, giving the plane the room'),
  editorSettings.values.previewCorner,
  (isChecked) => {
    editorSettings.set('previewCorner', isChecked);
    showMode();
  },
);

const viewer = createPreview(previewColumn, drawTimeline);
const transport = element('div', undefined, 'fx-transport');

transport.append(...[...viewer.bar.children].filter((child) => !(child instanceof HTMLSelectElement) && !child.classList.contains('viewer-settings-button') && child !== viewer.toggles));
viewer.viewBar.hidden = false;
viewer.viewBar.classList.add('option-menu-row');
viewer.viewBar.style.flexWrap = 'wrap';
viewMenu.panel.append(viewer.viewBar, viewer.toggles);

const unsaved = element('span', undefined, 'fx-unsaved');
let writeTarget = '';
let unsavedCount = 0;
const saveMenu = createActionMenu(l10n.t('Save'), l10n.t('Write the changes into the INI, forget them, or see where they go'), () => [
  { label: l10n.t('Save'), key: 'Ctrl+S', title: l10n.t('Write the changes into the INI (Ctrl+S)'), isDisabled: !unsavedCount, onSelect: saveWhatIsShown },
  { label: l10n.t('Discard changes'), title: l10n.t('Forget every change not saved'), isDisabled: !unsavedCount, onSelect: () => post({ kind: 'discard' }) },
  ...(writeTarget ? [{ label: writeTarget, isSeparated: true, isDisabled: true, onSelect: () => undefined }] : []),
]);

saveMenu.button.classList.add('fx-save');

const saveWhatIsShown = () => {
  (document.activeElement as HTMLElement | null)?.blur();
  post({ kind: 'save' });
};

toolbar.append(explorerToggle, modes, newEffect, layerMenu.element, addMenu.element, viewMenu.element, element('span', undefined, 'spacer'), unsaved, saveMenu.element);

createTimeline(timelineRoot, transport);
mountTextureCreator(body);

const say = (text: string, isError = false) => {
  status.textContent = text;
  status.title = text;
  status.classList.toggle('error', isError);
};

const nodes = createNodesView(structure, { say, runAddChoice });
const previewCorner = createPreviewCorner(
  body,
  previewColumn,
  (covered) => nodes.setCovered(covered),
  () => (cornerCheck.checked = editorSettings.values.previewCorner),
);

const showMode = () => {
  const isNodes = editorSettings.values.mode === 'nodes';

  structure.dataset.mode = editorSettings.values.mode;
  previewCorner.showMode(isNodes && !isGalleryShown);
  outlineMode.setAttribute('aria-pressed', String(!isNodes));
  nodesMode.setAttribute('aria-pressed', String(isNodes));
  nodes.setShown(isNodes);
};

for (const [button, mode] of [
  [outlineMode, 'outline'],
  [nodesMode, 'nodes'],
] as const) {
  button.addEventListener('click', () => {
    editorSettings.set('mode', mode);
    showMode();
  });
}

on('selection', () => {
  outline.showSelection();
  nodes.showSelection();
  renderInspector(inspector);
});
on('effect', () => {
  explorer.showSelection();
  outline.refresh();
  nodes.refresh();
  renderInspector(inspector);
});
on('names', () => {
  nodes.showNames();

  const focused = document.activeElement;

  if (focused instanceof HTMLInputElement && focused.closest('.name-picker')) {
    focused.dispatchEvent(new Event('input'));
  }
});

const keepSelection = () => {
  const followed = followedModule;
  const added = followed && findDefinition(followed.definition)?.modules.find((module) => module.slot.toLowerCase() === followed.slot.toLowerCase());

  followedModule = undefined;
  if (followed && added) {
    state.selection = { definition: followed.definition, block: added.line };
    return;
  }

  const selected = findDefinition(state.selection?.definition);
  const block = state.selection?.block;
  const isBlockKept = block === undefined || !!selected?.nuggets.some((each) => each.line === block) || !!selected?.modules.some((each) => each.line === block);

  if (!selected) {
    state.selection = state.effect ? { definition: state.effect.root } : undefined;
  } else if (!isBlockKept) {
    state.selection = { definition: selected.id };
  }
};

splitter.addEventListener('pointerdown', (event) => {
  const start = event.clientX;
  const width = structure.getBoundingClientRect().width;
  const [property, widest] = body.classList.contains('nodes') ? ['--nodes-width', 1400] : ['--structure-width', 600];

  splitter.classList.add('dragging');
  followPointer(
    (moved) => body.style.setProperty(property, `${Math.max(160, Math.min(widest, width + moved.clientX - start))}px`),
    () => splitter.classList.remove('dragging'),
    { element: splitter, pointerId: event.pointerId },
  );
});

window.addEventListener(
  'keydown',
  (event) => {
    const target = event.target as HTMLElement;
    const isTyping = target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'range';

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      event.stopPropagation();
      saveWhatIsShown();
      return;
    }
    if (isInOpenOptionMenu(target) || isTyping || !(event.ctrlKey || event.metaKey)) {
      return;
    }
    if (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y') {
      event.preventDefault();
      event.stopPropagation();
      post({ kind: event.key.toLowerCase() === 'y' || event.shiftKey ? 'redo' : 'undo' });
    }
  },
  true,
);

window.addEventListener('message', ({ data }: MessageEvent<ToFxEditorPage>) => {
  switch (data.kind) {
    case 'effect':
      state.revision = data.revision;
      state.effect = data.effect;
      state.preview = { ...data.preview, textures: { ...state.preview.textures, ...data.preview.textures } };
      writeTarget = data.writeTarget ? l10n.t('Writes to {0}', data.writeTarget) : '';
      if (data.isNewEffect) {
        state.selection = { definition: data.effect.root };
      }
      keepSelection();
      showEffect(data.isNewEffect);
      refreshTimeline(timelineRoot, data.isNewEffect);
      emit('effect');
      if (data.preview.notes.length && data.isNewEffect) {
        say(data.preview.notes.join(' · '));
      }
      break;
    case 'previewDefinitions':
      previewDefinitions(data.systems, data.fxLists);
      break;
    case 'names':
      state.names.set(data.references, data.names);
      emit('names');
      break;
    case 'status':
      say(data.text, data.isError);
      break;
    case 'effects':
      state.effects = data.effects;
      explorer.show(data.effects);
      emit('effects');
      break;
    case 'sample':
      gallery.takeSample(data.token, data.name, data.sample);
      break;
    case 'openGallery':
      gallery.open();
      break;
    case 'focusName': {
      const name = inspector.querySelector<HTMLInputElement>('.inspector-name');

      name?.focus();
      name?.select();
      break;
    }
    case 'noEffect':
      state.revision = 0;
      state.effect = undefined;
      state.preview = { systems: {}, fxLists: {}, textures: {}, notes: [] };
      state.selection = undefined;
      showEffect(true);
      refreshTimeline(timelineRoot, true);
      emit('effect');
      renderInspector(inspector);
      say('');
      break;
    case 'revealEffect':
      explorer.reveal({ kind: data.effectKind, name: data.name });
      break;
    case 'draft':
      unsavedCount = data.count;
      saveMenu.button.classList.toggle('has-changes', data.count > 0);
      unsaved.textContent = data.count ? l10n.t('{0} unsaved', data.count) : '';
      break;
    case 'select':
      if (findDefinition(data.definition)) {
        select({ definition: data.definition, ...(data.block === undefined ? {} : { block: data.block }) });
      } else {
        state.selection = { definition: data.definition };
      }
      break;
    case 'model':
      showModel(data.model);
      break;
    case 'sound':
      void pageSoundPlayer.receive(data);
      break;
  }
});

renderInspector(inspector);
outline.render();
showMode();
post({ kind: 'ready' });
showExplorer();

onThemeChange(() => {
  emit('effect');
  drawTimeline();
});
