import { l10n } from '../../core/l10n';
import { describeFlatForm } from '../../game/fx/composedEffectEdits';
import { element } from '../shared/element';
import type { EffectNode, EffectNodeRow, EffectPort, WiredReference } from './buildEffectNodes';
import { readKeys } from './keyEditors';
import { NUGGET_ICONS } from './outlineView';
import { findDefinition, state } from './page';

export interface EffectCardActions {
  pullWire(port: EffectPort, event: PointerEvent): void;
  dragRow(node: EffectNode, row: EffectNodeRow, line: HTMLElement, card: HTMLElement, event: PointerEvent): void;
  pressRow(node: EffectNode, row: EffectNodeRow, event: PointerEvent): void;
  pressCard(node: EffectNode, event: PointerEvent): void;
  pickTexture(node: EffectNode, button: HTMLButtonElement): void;
  zoomTo(node: EffectNode): void;
}

export const NODE_HUES: Record<EffectNode['kind'], number> = { fxList: 210, particleSystem: 28, sound: 140, texture: 280, stub: 0 };

export const PORT_HUES: Record<WiredReference, number> = { fxList: 210, particleSystem: 28, audioEvent: 140, texture: 280 };

const NODE_ICONS: Record<EffectNode['kind'], string> = { fxList: '☰', particleSystem: '✺', sound: '♪', texture: '▦', stub: '?' };

const PORT_LABELS: Record<string, () => string> = {
  slavesystem: () => l10n.t('slave'),
  perparticleattachedsystem: () => l10n.t('per particle'),
  eventfx: () => l10n.t('on event'),
};

const getColourStrip = (definitionId: string | undefined): string | undefined => {
  const module = findDefinition(definitionId)?.modules.find((each) => each.slot === 'Color');
  const keys = module ? readKeys(module.fields, 'Color') : [];

  if (!keys.length) {
    return undefined;
  }

  const last = Math.max(1, keys[keys.length - 1].frame);
  const colours = keys.map((key) => ({ colour: 'rgb' in key ? `rgb(${key.rgb.join(' ')})` : '', at: (key.frame / last) * 100 }));

  return colours.length === 1 ? colours[0].colour : `linear-gradient(to right, ${colours.map(({ colour, at }) => `${colour} ${at.toFixed(1)}%`).join(', ')})`;
};

const createPort = (port: EffectPort, actions: EffectCardActions): HTMLElement => {
  const dot = element('span', undefined, `fx-port${port.name ? ' wired' : ''}${port.isEditable ? '' : ' locked'}`);

  dot.dataset.port = port.id;
  dot.style.setProperty('--port-hue', String(PORT_HUES[port.references]));
  dot.title = port.name
    ? l10n.t('{0} = {1}. Drag onto a node to name another, or into empty space for more', port.field, port.name)
    : l10n.t('{0}: drag onto a node to name it, or into empty space for a new one', port.field);
  dot.addEventListener('pointerdown', (event) => {
    if (event.button === 0) {
      actions.pullWire(port, event);
    }
  });
  return dot;
};

const createRow = (node: EffectNode, row: EffectNodeRow, card: HTMLElement, actions: EffectCardActions): HTMLElement => {
  const line = element('div', undefined, 'fx-node-row');
  const isNugget = row.nuggetIndex !== undefined;

  if (row.block !== undefined) {
    line.dataset.block = String(row.block);
  }
  line.append(element('span', isNugget && node.isEditable ? '⋮⋮' : '', 'fx-node-handle'));
  line.append(element('span', NUGGET_ICONS[row.keyword.toLowerCase()] ?? '•', 'fx-node-icon'));
  line.append(element('span', row.keyword, 'fx-node-keyword'));
  if (row.detail) {
    line.append(element('span', row.detail, 'fx-node-detail'));
  }
  if (row.port) {
    line.append(createPort(row.port, actions));
  }
  if (isNugget) {
    const handle = line.firstElementChild as HTMLElement;

    line.dataset.nuggetIndex = String(row.nuggetIndex);
    handle.title = l10n.t('Drag to reorder: the nuggets run in file order');
    handle.addEventListener('pointerdown', (event) => {
      if (event.button === 0) {
        actions.dragRow(node, row, line, card, event);
      }
    });
  }
  line.addEventListener('pointerdown', (event) => {
    if (event.button === 0) {
      actions.pressRow(node, row, event);
    }
  });
  return line;
};

export const createEffectCard = (node: EffectNode, isRoot: boolean, actions: EffectCardActions): HTMLElement => {
  const isLeaf = node.kind === 'sound' || node.kind === 'texture';
  const card = element('div', undefined, `fx-node kind-${node.kind}${isLeaf ? ' leaf' : ''}${node.stub ? ` stub ${node.stub.reason}` : ''}${node.isReadOnly ? ' read-only' : ''}`);
  const head = element('div', undefined, 'fx-node-head');

  card.dataset.id = node.id;
  card.style.setProperty('--hue', String(NODE_HUES[node.kind]));
  if (!isRoot) {
    card.append(element('span', undefined, 'fx-node-in'));
  }
  head.append(element('span', NODE_ICONS[node.kind], 'fx-node-icon'), element('span', node.label, 'fx-node-label'));
  if (node.definition && !node.isEditable) {
    const badge = element('span', l10n.t('flat'), 'fx-node-badge');

    badge.title = describeFlatForm(node.label);
    head.append(badge);
  }
  if (node.isReadOnly) {
    const lock = element('span', '🔒', 'fx-node-lock');

    lock.title = l10n.t("In the game's files: the first edit writes the mod's own version");
    head.append(lock);
  }
  card.append(head);
  card.title = node.stub
    ? node.stub.reason === 'missing'
      ? l10n.t('{0} is not defined in the load order', node.label)
      : l10n.t('{0} is past what the editor follows of the effect', node.label)
    : '';

  if (node.kind === 'particleSystem') {
    const look = element('div', undefined, 'fx-node-look');
    const source = node.texture ? state.preview.textures[node.texture.toLowerCase()] : undefined;
    const facts = element('div', undefined, 'fx-node-facts');

    const thumbnail = source ? element('img') : element('span', l10n.t('none'), 'no-texture');

    if (thumbnail instanceof HTMLImageElement) {
      thumbnail.src = source!;
      thumbnail.alt = node.texture!;
    }
    if (node.definition && node.textureField) {
      const button = element('button', undefined, 'fx-node-texture');

      button.type = 'button';
      button.title = l10n.t('Pick a texture…');
      button.setAttribute('aria-haspopup', 'dialog');
      button.append(thumbnail);
      button.addEventListener('pointerdown', (event) => event.stopPropagation());
      button.addEventListener('click', () => actions.pickTexture(node, button));
      look.append(button);
    } else {
      look.append(thumbnail);
    }
    facts.append(element('span', node.texture ?? l10n.t('No texture')), element('span', node.shader ?? ''));
    look.append(facts);
    card.append(look);

    const strip = getColourStrip(node.definition);

    if (strip) {
      const bar = element('div', undefined, 'fx-node-strip');

      bar.style.background = strip;
      bar.title = l10n.t('Colour keys over the life');
      card.append(bar);
    }
  }
  if (node.rows.length || node.ports.length) {
    const rows = element('div', undefined, 'fx-node-rows');

    for (const row of node.rows) {
      rows.append(createRow(node, row, card, actions));
    }
    for (const port of node.ports) {
      const line = element('div', undefined, 'fx-node-row');

      line.append(
        element('span', '', 'fx-node-handle'),
        element('span', PORT_LABELS[port.field.toLowerCase()]?.() ?? port.field, 'fx-node-keyword'),
        element('span', port.name ?? '', 'fx-node-detail'),
        createPort(port, actions),
      );
      rows.append(line);
    }
    card.append(rows);
  } else if (node.kind === 'fxList') {
    card.append(element('div', l10n.t('No nuggets yet: Add ▾ or Shift+A'), 'fx-node-note'));
  }
  card.addEventListener('pointerdown', (event) => {
    if (event.button === 0 && !event.defaultPrevented) {
      actions.pressCard(node, event);
    }
  });
  card.addEventListener('dblclick', () => actions.zoomTo(node));
  return card;
};
