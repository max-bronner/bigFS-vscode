import { PLACE_FLAGS } from '../../formats/apt/aptMovie';
import type { FrameItem, Matrix2 } from '../../formats/apt/aptMovie';
import type { PlacementChange } from '../../formats/apt/writer/aptEdit';
import { send } from './send';
import { getVsCodeApi } from '../shared/vscodeApi';
import type { FromPage } from './protocol';

import { CLIP_EVENTS, formatBitNames, createBitSelect } from './scriptSites';
import { byId } from './dom';
import { blockCard } from './blocks/blockCard';
import {
  action,
  characterPicker,
  createField,
  numberField,
  placementColour,
  createSection,
  textField,
} from './blocks/controls';
import { commit, isEditable } from './edit';
import { DOWN, OVER, UP } from './buttonState';
import { describeInstance } from './describeInstance';
import { describeOrigin, getInstanceName } from './componentNames';
import { describeUses } from './describeUses';
import type { Instance } from './instance';
import { currentPlayer, getInspectedInstance, render } from './stage';
import { createSymbolUses } from './symbolUses';
import { attachMenu } from '../shared/popupMenu';
import { duplicateEntries } from './itemCommands';
import { movie, state } from './state';
import { l10n } from '../../core/l10n';

const vscode = getVsCodeApi<FromPage>();

const panel = byId('inspector');

const TYPE_NAMES: Record<string, string> = {
  sprite: l10n.t('Sprite'),
  movie: l10n.t('Movie'),
  button: l10n.t('Button'),
  shape: l10n.t('Shape'),
  image: l10n.t('Image'),
  editText: 'EditText',
  text: l10n.t('Text'),
};

const act = (change: () => void) => () => {
  change();
  render();
  showInspector();
};

const label = (text: string): HTMLSpanElement => {
  const element = document.createElement('span');

  element.textContent = text;
  return element;
};

const breadcrumb = (instance: Instance): HTMLElement => {
  const chain: Instance[] = [];
  const element = document.createElement('div');

  for (let at: Instance | undefined = instance; at; at = at.parent) {
    chain.unshift(at);
  }
  element.className = 'field';
  chain.forEach((step, index) => {
    const link = document.createElement('a');

    link.href = '#';
    link.textContent = index ? getInstanceName(step) : movie().name;
    link.title = describeInstance(step);
    link.onclick = (event) => {
      event.preventDefault();
      state.inspected = step.path;
      render();
      showInspector();
    };
    element.append(link, ...(index < chain.length - 1 ? [label(' › ')] : []));
  });
  return element;
};

const frameText = (instance: Instance): string => {
  const here = currentPlayer()
    .labels(instance)
    .filter((each) => each.frame === instance.frame);

  return (
    l10n.t('{0} of {1}', instance.frame, instance.frames.length) +
    (here.length ? ` "${here.map((each) => each.label).join('", "')}"` : '') +
    (instance.playing ? l10n.t(' · playing') : l10n.t(' · stopped'))
  );
};

export const updateInspector = (): void => {
  const position = document.getElementById('inspector-frame');
  const instance = getInspectedInstance();

  if (position && instance) {
    position.textContent = frameText(instance);
  }
};

const timelineControls = (instance: Instance): HTMLElement[] => {
  const player = currentPlayer();
  const labels = player.labels(instance);
  const position = label(frameText(instance));

  position.id = 'inspector-frame';

  const rows = [
    createField(l10n.t('Frame'), position),
    createField(
      '',
      action(
        l10n.t('▶ play'),
        act(() => (instance.playing = true)),
      ),
      action(
        l10n.t('■ stop'),
        act(() => (instance.playing = false)),
      ),
      action(
        '‹',
        act(() => player.goTo(instance, instance.frame - 1, false)),
      ),
      action(
        '›',
        act(() => player.goTo(instance, instance.frame + 1, false)),
      ),
    ),
  ];

  if (labels.length) {
    rows.push(
      createSection(l10n.t('Labels')),
      ...labels.map((each) =>
        createField(
          `${each.frame}`,
          label(each.label),
          action(
            'gotoAndPlay',
            act(() => player.goTo(instance, each.frame, true)),
          ),
          action(
            'gotoAndStop',
            act(() => player.goTo(instance, each.frame, false)),
          ),
        ),
      ),
    );
  }
  return rows;
};

const buttonControls = (instance: Instance): HTMLElement => {
  const player = currentPlayer();
  const states: [string, number | undefined][] = [
    ['Pointer', undefined],
    ['Up', UP],
    ['Over', OVER],
    ['Down', DOWN],
  ];

  return createField(
    l10n.t('State'),
    ...states.map(([name, value]) => {
      const choice = action(
        name,
        act(() => player.force(instance, value)),
      );

      if (instance.forced === value) {
        choice.classList.add('chosen');
      }
      choice.title =
        value === undefined
          ? l10n.t('Follow the pointer (in interact mode)')
          : l10n.t('Hold the button {0}', name.toLowerCase());
      return choice;
    }),
  );
};

export const showInspector = (): void => {
  const instance = getInspectedInstance();

  if (!instance) {
    panel.replaceChildren();
    return;
  }

  const { character } = instance;
  const kind = character
    ? (TYPE_NAMES[character.type] ?? character.type)
    : l10n.t({ message: 'Import', comment: 'an APT import' });
  const heading = document.createElement('div');
  const origin = document.createElement('div');

  heading.className = 'inspector-name';
  heading.textContent = instance.parent ? getInstanceName(instance) : movie().name;
  origin.className = 'muted';
  origin.textContent = describeOrigin(instance, movie());

  const uses = instance.character && instance.parent && instance.id >= 0 ? describeUses(movie(), instance.movie, instance.id) : undefined;
  const usesLine = document.createElement('div');

  usesLine.className = 'muted';
  usesLine.textContent = uses?.text ?? '';

  const parts: HTMLElement[] = [
    heading,
    origin,
    ...(uses ? [usesLine] : []),
    breadcrumb(instance),
    createField(
      '',
      label(`#${instance.id} ${kind}`),
      action(
        l10n.t('Close'),
        act(() => (state.inspected = undefined)),
      ),
    ),
  ];

  if (character?.type === 'sprite' || character?.type === 'movie') {
    parts.push(...timelineControls(instance));
  }
  if (character?.type === 'button') {
    parts.push(buttonControls(instance));
  }
  const owner = instance.parent?.movie;
  const cards = [
    blockCard({
      key: `instance:${instance.path}`,
      kind: 'instance',
      title: l10n.t('Instance'),
      summary: instance.parent ? getInstanceName(instance) : movie().name,
      open: true,
      body: () => parts,
    }),
  ];

  if (isEditable(instance)) {
    cards.push(
      blockCard({
        key: `placement:${instance.path}`,
        kind: 'placement',
        title: l10n.t('Placement'),
        summary: instance.name ? `"${instance.name}"` : `@${depthOf(instance)}`,
        open: true,
        body: () => editControls(instance),
      }),
    );
  } else if (owner && owner !== state.movie) {
    parts.push(createField('', label(l10n.t('Edit it in {0}', owner.name))));
  }
  const usedIn = instance.parent && instance.id >= 0 ? createSymbolUses(instance.movie, instance.id) : undefined;

  panel.replaceChildren(...(usedIn ? [usedIn] : []), ...cards);
};

const decompose = ([a, b, c, d]: Matrix2) => {
  const scaleX = Math.hypot(a, b);
  const rotation = Math.atan2(b, a);
  const scaleY = scaleX ? (a * d - b * c) / scaleX : Math.hypot(c, d);
  const skew = scaleX ? (a * c + b * d) / (scaleX * scaleX) : 0;

  return { scaleX, scaleY, rotation, skew };
};

const compose = (
  scaleX: number,
  scaleY: number,
  rotation: number,
  skew: number,
): Matrix2 => {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);

  return [
    scaleX * cos,
    scaleX * sin,
    scaleX * skew * cos - scaleY * sin,
    scaleX * skew * sin + scaleY * cos,
  ];
};

const round = (value: number, places = 3) =>
  Math.round(value * 10 ** places) / 10 ** places;

const depthOf = (instance: Instance) =>
  Number(instance.path.slice(instance.path.lastIndexOf('/') + 1));

export const findFreeDepth = (timeline: Instance): number =>
  Math.max(
    0,
    ...timeline.frames.flatMap((frame) =>
      frame.items.flatMap((item) =>
        item.type === 'placeObject' || item.type === 'removeObject'
          ? [item.depth]
          : [],
      ),
    ),
  ) + 1;

type PlaceItem = Extract<FrameItem, { type: 'placeObject' }>;

const placementRecords = (
  instance: Instance,
): { placed?: PlaceItem; colour?: PlaceItem; ratio?: number } => {
  const parent = instance.parent!;
  const depth = depthOf(instance);
  let placed: PlaceItem | undefined;
  let colour: PlaceItem | undefined;
  let ratio: number | undefined;

  for (let index = 0; index <= parent.frame; index++) {
    for (const item of parent.frames[index]?.items ?? []) {
      if (item.type === 'removeObject' && item.depth === depth) {
        colour = undefined;
        ratio = undefined;
      } else if (item.type === 'placeObject' && item.depth === depth) {
        if (item.offset === instance.placedItem) {
          placed = item;
        }
        if (!(item.flags & PLACE_FLAGS.move)) {
          colour = undefined;
          ratio = undefined;
        }
        ratio = item.ratio ?? ratio;
        if (item.colorTransform !== undefined) {
          colour = item;
        }
      }
    }
  }
  return { placed, colour, ratio };
};

const checkbox = (
  isChecked: boolean,
  title: string,
  onCommit: (isChecked: boolean) => void,
): HTMLInputElement => {
  const element = document.createElement('input');

  element.type = 'checkbox';
  element.checked = isChecked;
  element.title = title;
  element.onchange = () => onCommit(element.checked);
  return element;
};

const editControls = (instance: Instance): HTMLElement[] => {
  const parent = instance.parent!;
  const timeline = parent.id;
  const depth = depthOf(instance);
  const parts = decompose(instance.matrix);
  const write = (matrix: Matrix2, translate = instance.translate) =>
    commit(instance, [...matrix, ...translate]);
  const numeric = (
    name: string,
    value: number,
    onCommit: (value: number) => void,
  ) => numberField(round(value), onCommit, name, 'short');
  const siblings = [...parent.children.keys()]
    .map(Number)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const index = siblings.indexOf(depth);
  const { placed, colour } = placementRecords(instance);
  const writePlaced = (change: PlacementChange) =>
    send({
      kind: 'placement',
      offset: instance.placedItem ?? instance.matrixItem!,
      change,
    });

  const writeColour = (change: PlacementChange) =>
    send({
      kind: 'placement',
      offset: colour?.offset ?? instance.matrixItem!,
      change,
    });
  const events = createBitSelect(CLIP_EVENTS, 1 << 9);
  const clipScript =
    instance.character?.type === 'sprite' && instance.placedItem !== undefined
      ? [
          createField(
            l10n.t('Add'),
            events,
            action(l10n.t('Clip script'), () =>
              vscode.postMessage({
                kind: 'addScript',
                label: l10n.t('{0} @{1} on {2}', parent.movie.name, depth, formatBitNames(Number(events.value), CLIP_EVENTS)),
                to: {
                  kind: 'clip',
                  offset: instance.placedItem!,
                  events: Number(events.value),
                },
              }),
            ),
            ...(state.clipboard.script !== undefined
              ? [
                  action(l10n.t('Paste script'), () =>
                    vscode.postMessage({
                      kind: 'pasteScript',
                      to: { kind: 'clip', offset: instance.placedItem!, events: state.clipboard.script || Number(events.value) },
                    }),
                  ),
                ]
              : []),
          ),
        ]
      : [];

  return [
    ...clipScript,
    createField(
      l10n.t('Position'),
      numeric('x', instance.translate[0], (x) =>
        write(instance.matrix, [x, instance.translate[1]]),
      ),
      numeric('y', instance.translate[1], (y) =>
        write(instance.matrix, [instance.translate[0], y]),
      ),
    ),
    createField(
      l10n.t({ message: 'Scale', comment: 'a transform field' }),
      numeric(l10n.t('scale x'), parts.scaleX, (value) =>
        write(compose(value, parts.scaleY, parts.rotation, parts.skew)),
      ),
      numeric(l10n.t('scale y'), parts.scaleY, (value) =>
        write(compose(parts.scaleX, value, parts.rotation, parts.skew)),
      ),
    ),
    createField(
      l10n.t('Rotation °'),
      numeric('degrees', (parts.rotation * 180) / Math.PI, (degrees) =>
        write(
          compose(
            parts.scaleX,
            parts.scaleY,
            (degrees * Math.PI) / 180,
            parts.skew,
          ),
        ),
      ),
      ...(Math.abs(parts.skew) > 1e-6
        ? [label(l10n.t('skew {0}', round(parts.skew)))]
        : []),
    ),
    createField(
      l10n.t('Character'),
      characterPicker(instance.placed, (character) =>
        writePlaced({ character }),
      ),
    ),
    createField(
      l10n.t('Multiply'),
      placementColour(
        'colorTransform',
        colour?.colorTransform ?? 0xffffffff,
        writeColour,
        l10n.t('Multiply'),
      ),
    ),
    createField(
      l10n.t({ message: 'Add', comment: 'colour transform' }),
      placementColour('colorAdd', colour?.colorAdd ?? 0, writeColour, l10n.t({ message: 'Add', comment: 'colour transform' })),
    ),
    createField(
      l10n.t('Ratio'),
      numeric('ratio', placed?.ratio ?? 0, (ratio) => writePlaced({ ratio })),
      label(l10n.t('Move')),
      checkbox(
        ((placed?.flags ?? 0) & PLACE_FLAGS.move) !== 0,
        l10n.t('Modify what is at the depth instead of placing anew'),
        (isMove) => writePlaced({ isMove }),
      ),
    ),
    createField(
      l10n.t('Clip depth'),
      numeric(l10n.t('clip depth'), placed?.clipDepth ?? 0, (clipDepth) =>
        writePlaced({ clipDepth }),
      ),
      checkbox(
        placed?.clipDepth !== undefined,
        l10n.t('Mask the depths above this one up to the clip depth'),
        (isOn) =>
          writePlaced(
            isOn
              ? { clipDepth: placed?.clipDepth ?? depth }
              : { clear: ['clipDepth'] },
          ),
      ),
    ),
    createField(
      l10n.t('Name'),
      textField(instance.name ?? '', (name) =>
        send({
          kind: 'placement',
          offset: instance.placedItem ?? instance.matrixItem!,
          change: { name },
        }),
      ),
    ),
    createField(
      '',
      attachMenu(action(l10n.t('Duplicate'), () => {}), duplicateEntries),
      action(l10n.t('Remove'), () => {
        state.inspected = undefined;
        send(
          instance.born === parent.frame && instance.placedItem !== undefined
            ? {
                kind: 'removeItem',
                timeline,
                frame: parent.frame,
                offset: instance.placedItem,
              }
            : { kind: 'removeObject', timeline, frame: parent.frame, depth },
        );
      }),
      ...[
        ['Forward', siblings[index + 1]],
        ['Backward', siblings[index - 1]],
      ].map(([name, other]) => {
        const element = action(name as string, () => {
          state.inspected = `${parent.path}/${other}`;
          send({ kind: 'swapDepths', timeline, a: depth, b: other as number });
        });

        element.disabled = other === undefined;
        element.title = l10n.t('Swap depth {0} with {1}', depth, other ?? 'nothing');
        return element;
      }),
    ),
  ];
};
