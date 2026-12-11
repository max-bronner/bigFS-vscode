import { l10n } from '../../core/l10n';
import { createPreviewSettings, readKeptSettings } from '../shared/createPreviewSettings';
import { element } from '../shared/element';
import { getVsCodeApi } from '../shared/vscodeApi';
import { createModelCompare } from './createModelCompare';
import type { ModelCompare } from './createModelCompare';
import { createTextureCompare } from './createTextureCompare';
import type { TextureCompare } from './createTextureCompare';
import { TEXTURE_SECTION, TEXTURE_SETTINGS } from './previewPageSettings';
import type { ComparedSide, CompareSideLabel, FromComparePage, ToComparePage } from './protocol';

const vscode = getVsCodeApi<FromComparePage>();
const settings = createPreviewSettings(
  readKeptSettings(),
  (changed) => vscode.postMessage({ kind: 'keepSettings', settings: changed }),
  vscode,
);
const page = document.getElementById('compare')!;
const bar = element('div', undefined, 'compare-bar');
const lock = element('button', undefined, 'compare-lock');
const lockHint = element('span', undefined, 'compare-hint');
const details = element('button', l10n.t('Details'));
const sides = element('div', undefined, 'compare-sides');
const SIDE_NAMES: Record<ComparedSide, string> = { original: l10n.t('Original'), changed: l10n.t('Changed') };

const createHeading = (name: ComparedSide, title: string) => {
  const heading = element('div', undefined, 'compare-heading');

  heading.append(element('strong', SIDE_NAMES[name]), title);
  heading.title = title;
  return heading;
};

const createColumn = (name: ComparedSide) => {
  const column = element('section', undefined, `compare-side compare-${name}`);
  const label = element('div', undefined, 'compare-label');
  const view = element('div', undefined, 'compare-view');

  column.dataset.side = name;
  label.append(createHeading(name, l10n.t('Loading…')), element('div', undefined, 'compare-reads'));
  column.append(label, view);
  return { column, label, view };
};

const columns = { original: createColumn('original'), changed: createColumn('changed') };

const showLabel = (name: ComparedSide, { title, loadOrder }: CompareSideLabel) => {
  const reads = element('div', l10n.t('Load order: {0}', loadOrder.join(' › ')), 'compare-reads');

  reads.title = l10n.t('This side reads the textures, skeleton and animations of its file through this load order, highest first');
  columns[name].label.replaceChildren(createHeading(name, title), reads);
};

const showLock = (isLocked: boolean) => {
  lock.textContent = isLocked ? l10n.t('🔒 Locked') : l10n.t('🔓 Unlocked');
  lock.setAttribute('aria-pressed', String(isLocked));
  lock.title = isLocked
    ? l10n.t('Locked: what is done to one side is done to the other. Click to move them apart.')
    : l10n.t('Unlocked: each side moves on its own. Click to lock; the changed side then takes the original\'s view.');
  lockHint.textContent = isLocked
    ? l10n.t('Both sides move together')
    : l10n.t('Each side moves on its own');
};

const showDetails = (isShown: boolean) => {
  page.classList.toggle('shows-details', isShown);
  details.setAttribute('aria-pressed', String(isShown));
};

let models: ModelCompare | undefined;
let textures: TextureCompare | undefined;
const getLink = () => (models ?? textures)?.link;

lock.id = 'compareLock';
details.id = 'compareDetails';
details.title = l10n.t('Show each model\'s facts and parts beside it');
details.hidden = true;
lock.onclick = () => {
  const link = getLink();

  link?.setLocked(!link.isLocked());
};
details.onclick = () => showDetails(!page.classList.contains('shows-details'));
showLock(true);
showDetails(false);
bar.append(lock, lockHint, details);
sides.append(columns.original.column, element('div', undefined, 'compare-divider'), columns.changed.column);
page.append(bar, sides);

const errors: Partial<Record<ComparedSide, string>> = {};

const showErrors = () => {
  for (const [name, message] of Object.entries(errors) as [ComparedSide, string][]) {
    columns[name].view.replaceChildren(element('p', l10n.t('Cannot show this file: {0}', message), 'error'));
  }
};

window.addEventListener('message', ({ data }: MessageEvent<ToComparePage>) => {
  switch (data.kind) {
    case 'side': {
      const { side, content } = data;

      showLabel(side, data.label);
      if (content.kind === 'model') {
        details.hidden = false;
        models ??= createModelCompare(
          { original: columns.original.view, changed: columns.changed.view },
          settings,
          (name, file) => vscode.postMessage({ kind: 'animation', side: name, file }),
          showLock,
        );
        showErrors();
        models.show(side, content);
      } else if (content.kind === 'texture') {
        textures ??= createTextureCompare(
          { original: columns.original.view, changed: columns.changed.view },
          settings.section(TEXTURE_SECTION, TEXTURE_SETTINGS),
          showLock,
        );
        showErrors();
        textures.show(side, content);
      } else {
        errors[side] = content.message;
        showErrors();
      }
      break;
    }
    case 'animations':
      models?.setAnimations(data.side, data.own, data.foreign);
      break;
    case 'animation':
      models?.play(data.side, data);
      break;
    case 'animationError':
      models?.showClipError(data.side, data.file, data.message);
      break;
  }
});

vscode.postMessage({ kind: 'ready' });
