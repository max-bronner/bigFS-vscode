import {
  formatTypedConst,
  getTypedConstValue,
  isTypedConst,
  parseTypedConst,
} from '../../formats/apt/aptConstant';
import type { ConstValue } from '../../formats/apt/aptConstant';
import type { Character, Frame } from '../../formats/apt/aptMovie';
import type { Behaviour } from '../../formats/apt/aptBehaviour';
import type { AptEdit } from '../../formats/apt/writer/aptEdit';
import { byId } from './dom';
import { send } from './send';
import { getVsCodeApi } from '../shared/vscodeApi';
import type { FromPage } from './protocol';
import { BUTTON_CONDITIONS, CLIP_EVENTS, formatBitNames } from './scriptSites';
import { movie, state } from './state';
import { describeCharacter } from './describeCharacter';
import { TYPE_NAMES } from './typeNames';
import { findMovieNamed, resolve } from './resolve';
import { openImportPicker } from './importPicker';
import { pickCharacter } from './pickCharacter';
import { placeExisting } from './placeExisting';
import { getFrames } from './timeline';
import { showDrawing } from './drawingPanel';
import { editHitMesh } from './hitMeshPanel';
import { showSideTab } from './sideTabs';
import { createSymbolUses } from './symbolUses';
import { openMenu } from '../shared/popupMenu';
import { symbolCopyEntries } from './itemCommands';
import { createTextStatus } from './createTextDialog';
import { addMenu } from './blocks/addMenu';
import { blockCard, reorderList } from './blocks/blockCard';
import { addChoices, kindOfCharacter, moveTarget } from './blocks/blockModel';
import {
  action,
  characterPicker,
  colourField,
  createField,
  flagToggles,
  formatHexWord,
  hexField,
  listField,
  numberField,
  createSection,
  text,
  textField,
  tupleFields,
} from './blocks/controls';
import { scriptBlock } from './blocks/scriptBlock';
import {
  BUTTON_STATES,
  buttonConditionToggles,
  buttonRecordBlock,
  frameItemBlock,
  textRunBlock,
} from './recordFields';
import { formatCount } from '../../core/messages';
import { packArgb, unpackArgb } from '../../formats/apt/aptColor';
import { l10n } from '../../core/l10n';


const vscode = getVsCodeApi<FromPage>();

const details = byId('details');
const frameInput = byId<HTMLInputElement>('frame');

export const GO_TO_FRAME = 'apt-go-to-frame';

const scriptsOutsideFrame = (character: Character) => {
  const timeline = character.id;
  const sites: Parameters<typeof scriptBlock>[0][] = [];

  getFrames(movie(), character).forEach((frame, index) => {
    if (index === state.frame) {
      return;
    }
    for (const item of frame.items) {
      if (item.type === 'action' || item.type === 'initAction') {
        sites.push({
          label:
            item.type === 'action'
              ? l10n.t('frame {0}', index)
              : l10n.t('frame {0} init #{1}', index, item.sprite),
          block: item.block,
          tab: l10n.t('{0} #{1} frame {2}', movie().name, timeline, index),
          remove: {
            kind: 'removeItem',
            timeline,
            frame: index,
            offset: item.offset,
          },
        });
      }
      if (item.type === 'placeObject') {
        (item.clipActions ?? []).forEach((clip, clipIndex) =>
          sites.push({
            label: l10n.t('frame {0} @{1} on {2}', index, item.depth, formatBitNames(clip.events, CLIP_EVENTS)),
            block: clip.block,
            events: clip.events,
            tab: l10n.t('{0} #{1} frame {2} @{3}', movie().name, timeline, index, item.depth),
            remove: {
              kind: 'removeClipAction',
              offset: item.offset,
              index: clipIndex,
            },
          }),
        );
      }
    }
  });
  return sites;
};

const addScript = (
  to: Extract<FromPage, { kind: 'addScript' }>['to'],
  label: string,
): void =>
  vscode.postMessage({
    kind: 'addScript',
    to,
    label: `${movie().name} ${label}`,
  });

const bounds = (
  character: Extract<Character, { bounds: unknown }>,
  change: (field: string) => (value: unknown) => void,
) =>
  createField(
    l10n.t('Bounds'),
    tupleFields(
      [...character.bounds] as number[],
      ['left', 'top', 'right', 'bottom'],
      change('bounds'),
    ),
  );

const constantBlocks = (): HTMLElement => {
  const items = movie().consts ?? [];
  const constEdit = (index: number, value: ConstValue) =>
    vscode.postMessage({
      kind: 'constEdit',
      change: { index, value, asRegister: typeof value === 'number' },
    });
  const describe = (value: ConstValue) =>
    isTypedConst(value)
      ? `${value.type} ${formatTypedConst(value)}`
      : String(value);
  const valueField = (index: number, value: ConstValue) => {
    if (typeof value === 'string') {
      return textField(value, (next) => constEdit(index, next));
    }
    if (typeof value === 'number') {
      return numberField(value, (next) => constEdit(index, next));
    }

    const field = textField(formatTypedConst(value), (next) => {
      const typed = parseTypedConst(value.type, next.trim());

      if (typed) {
        constEdit(index, typed);
      } else {
        field.value = formatTypedConst(value);
      }
    });

    return field;
  };

  return blockCard({
    key: 'consts',
    kind: 'constant',
    title: l10n.t('Constants'),
    summary: l10n.t('{0} items', items.length),
    body: () =>
      items.map((value, index) => {
        const kind = document.createElement('select');

        kind.className = 'bk-select';
        kind.add(
          new Option('string', 'string', false, typeof value === 'string'),
        );
        kind.add(
          new Option('number', 'number', false, typeof value === 'number'),
        );
        if (isTypedConst(value)) {
          kind.add(new Option(value.type, value.type, false, true));
        }
        kind.onchange = () => {
          const plain = isTypedConst(value)
            ? (getTypedConstValue(value) ?? value.word)
            : value;

          constEdit(
            index,
            kind.value === 'string' ? String(plain) : Number(plain) >>> 0 || 0,
          );
        };

        return blockCard({
          key: `const:${index}`,
          kind: 'constant',
          title: `#${index}`,
          summary: describe(value).slice(0, 40),
          body: () => [
            createField(l10n.t('Value'), kind, valueField(index, value), ...(typeof value === 'string' ? createTextStatus(value) : [])),
          ],
        });
      }),
  });
};

const importSource = (character: Character): HTMLElement[] => {
  const entry = movie().imports.find((each) => each.character === character.id);

  if (!entry) {
    return [createField(l10n.t({ message: 'Import', comment: 'an APT import' }), text(l10n.t('no import fills this slot')))];
  }

  const target = findMovieNamed(entry.movie);
  const resolved = resolve(movie(), character.id);
  const exported = target?.exports.find(
    (each) => each.name.toLowerCase() === entry.name.toLowerCase(),
  );

  return [
    createField(
      l10n.t('From'),
      text(
        target
          ? `${target.name}${target.origin ? ' · ' + target.origin : ''}`
          : l10n.t('{0}: no install holds this movie', entry.movie),
      ),
      ...(target
        ? [
            action(l10n.t('Open'), () =>
              vscode.postMessage({
                kind: 'openMovie',
                name: entry.movie,
                character: exported?.character,
              }),
            ),
          ]
        : []),
    ),
    createField(
      l10n.t({ message: 'Export', comment: 'an APT export' }),
      text(
        resolved
          ? `${entry.name} → #${exported!.character} ${TYPE_NAMES[resolved.character.type]}` +
              (resolved.movie !== target ? l10n.t(' in {0}', resolved.movie.name) : '')
          : target && !exported
            ? l10n.t('{0}: {1} exports no such name', entry.name, target.name)
            : entry.name,
      ),
    ),
  ];
};

const movieBody = (character: Extract<Character, { type: 'movie' }>) => {
  const source = movie();
  const size = [character.record.screenWidth, character.record.screenHeight];

  const exports = source.exports.map((entry, index) =>
    blockCard({
      key: `export:${index}`,
      kind: 'export',
      title: entry.name,
      summary: `→ #${entry.character}`,
      onRemove: () => send({ kind: 'removeExport', index }),
      body: () => [
        createField(
          l10n.t('Name'),
          textField(entry.name, (name) =>
            send({ kind: 'export', index, name }),
          ),
        ),
        createField(
          l10n.t('Character'),
          characterPicker(entry.character, (value) =>
            send({ kind: 'export', index, character: value }),
          ),
        ),
      ],
    }),
  );
  const imports = source.imports.map((entry, index) =>
    blockCard({
      key: `import:${index}`,
      kind: 'import',
      title: `${entry.movie}:${entry.name}`,
      summary: l10n.t('slot #{0}', entry.character),
      onRemove: () => send({ kind: 'removeImport', index }),
      body: () => [
        createField(
          l10n.t('Movie'),
          textField(entry.movie, (value) =>
            send({ kind: 'import', index, movie: value }),
          ),
        ),
        createField(
          l10n.t('Name'),
          textField(entry.name, (name) =>
            send({ kind: 'import', index, name }),
          ),
        ),
        createField(
          l10n.t('Slot'),
          numberField(entry.character, (value) =>
            send({ kind: 'import', index, character: value }),
          ),
        ),
      ],
    }),
  );
  const add = (id: string) => {
    if (id === 'export') {
      send({
        kind: 'addExport',
        name: `Export${source.exports.length + 1}`,
        character: 1,
      });
    } else if (id === 'import') {
      openImportPicker();
    } else {
      send({ kind: 'addCharacter', type: id as 'editText' });
    }
  };

  return [
    createField(
      l10n.t('Screen'),
      tupleFields(size, ['width', 'height'], ([width, height]) =>
        send({ kind: 'screen', width, height }),
      ),
    ),
    createField(
      l10n.t('Word +36'),
      numberField(character.record.unknown36, (value) =>
        send({ kind: 'movieUnknown36', value }),
      ),
    ),
    createField(
      l10n.t('Movie'),
      action(l10n.t('Rename movie…'), () =>
        vscode.postMessage({ kind: 'manageMovie', action: 'rename' }),
      ),
      action(l10n.t('Delete movie…'), () =>
        vscode.postMessage({ kind: 'manageMovie', action: 'delete' }),
      ),
    ),
    createSection(l10n.t('Exports ({0})', exports.length)),
    ...exports,
    createSection(l10n.t('Imports ({0})', imports.length)),
    ...imports,
    constantBlocks(),
    addMenu(l10n.t('Add block'), addChoices('movie'), add),
  ];
};

const characterBody = (character: Character): Node[] => {
  const change =
    (name: string) =>
    (value: unknown): void =>
      send({
        kind: 'character',
        id: character.id,
        change: { field: name, value },
      } as AptEdit);
  const fields: Node[] = [];

  if ('bounds' in character) {
    fields.push(bounds(character, change));
  }
  switch (character.type) {
    case 'editText': {
      const argb = character.color >>> 0;
      const hex = hexField(argb, change('color'));

      fields.push(
        createField(
          l10n.t('Text'),
          textField(character.text ?? '', (value) =>
            change('text')(value === '' ? undefined : value),
          ),
          ...createTextStatus(character.text),
        ),
        createField(
          l10n.t('Variable'),
          textField(character.variable ?? '', (value) =>
            change('variable')(value.trim() === '' ? undefined : value.trim()),
          ),
        ),
        createField(
          l10n.t('Colour'),
          colourField(
            unpackArgb(argb),
            (channels) => change('color')(packArgb(channels)),
            { label: l10n.t('Colour'), onInput: (channels) => (hex.value = formatHexWord(packArgb(channels))) },
          ),
          hex,
        ),
        createField(
          l10n.t('Font height'),
          numberField(character.fontHeight, change('fontHeight')),
        ),
        createField(l10n.t('Font'), characterPicker(character.font, change('font'))),
        createField(
          l10n.t('Alignment'),
          numberField(character.alignment, change('alignment')),
        ),
        createField(
          l10n.t('Style'),
          flagToggles(
            [
              ['readonly', 1],
              ['multiline', 2],
              ['wordwrap', 4],
            ],
            (character.readonly ? 1 : 0) |
              (character.multiline ? 2 : 0) |
              (character.wordwrap ? 4 : 0),
            (word) => {
              for (const [name, bit] of [
                ['readonly', 1],
                ['multiline', 2],
                ['wordwrap', 4],
              ] as const) {
                if (!!(word & bit) !== !!character[name]) {
                  change(name)(word & bit ? 1 : 0);
                }
              }
            },
          ),
        ),
      );
      break;
    }
    case 'font':
      fields.push(
        createField(
          l10n.t('Font name'),
          textField(character.name ?? '', (value) =>
            change('fontName')(value || undefined),
          ),
        ),
        createField(
          l10n.t('Glyph ids'),
          listField(character.glyphs.join(', '), 1, (ids) =>
            change('glyphs')(ids.map(([id]) => id)),
          ),
        ),
      );
      break;
    case 'morph':
      fields.push(
        createField(
          l10n.t('Start shape'),
          characterPicker(character.startShape, change('startShape')),
        ),
        createField(
          l10n.t('End shape'),
          characterPicker(character.endShape, change('endShape')),
        ),
      );
      break;
    case 'text': {
      const font =
        character.records[0]?.font ??
        movie().characters.find((each) => each.type === 'font')?.id ??
        1;

      fields.push(
        createField(
          l10n.t('Matrix'),
          tupleFields(
            [...character.matrix, ...character.translate],
            ['a', 'b', 'c', 'd', 'x', 'y'],
            (values) => {
              const was = [...character.matrix, ...character.translate];

              if (
                values.slice(0, 4).some((value, index) => value !== was[index])
              ) {
                change('matrix')(values.slice(0, 4));
              } else {
                change('translate')(values.slice(4));
              }
            },
          ),
        ),
        createSection(l10n.t('Text runs ({0})', character.records.length)),
        ...character.records.map((record, index) =>
          textRunBlock(character, record, index),
        ),
        addMenu(l10n.t('Add block'), addChoices('text'), () =>
          send({ kind: 'addTextRecord', id: character.id, font }),
        ),
      );
      break;
    }
    case 'sprite':
      fields.push(createField(l10n.t('Frames'), text(String(character.frameCount))));
      break;
    case 'image':
      fields.push(
        createField(l10n.t('Texture id'), numberField(character.texture, change('texture'))),
      );
      break;
    case 'shape':
      fields.push(
        createField(
          l10n.t('Geometry'),
          numberField(character.geometry, change('geometry')),
          action(l10n.t('Open .ru'), () =>
            vscode.postMessage({
              kind: 'openGeometry',
              geometry: character.geometry,
            }),
          ),
          action(l10n.t('Draw…'), () => showSideTab('inspector'), l10n.t('Its fills and lines, and tools to draw more')),
        ),
      );
      break;
    case 'button': {
      const depth =
        Math.max(0, ...character.records.map((record) => record.depth)) + 1;
      const records = reorderList(
        Object.assign(document.createElement('div'), {}),
        (from, to) =>
          send({
            kind: 'moveButtonRecord',
            id: character.id,
            from,
            to: moveTarget(character.records.length, from, to),
          }),
      );
      const actions = character.actions.map((entry, index) =>
        scriptBlock({
          label: l10n.t('on {0}', formatBitNames(entry.condition, BUTTON_CONDITIONS)),
          block: entry.block,
          tab: l10n.t('{0} #{1} on {2}', movie().name, character.id, formatBitNames(entry.condition, BUTTON_CONDITIONS)),
          remove: { kind: 'removeButtonAction', id: character.id, index },
          when: () =>
            buttonConditionToggles(character.id, index, entry.condition),
        }),
      );

      records.append(
        ...character.records.map((record, index) =>
          buttonRecordBlock(
            character.id,
            record,
            index,
            character.records.length,
          ),
        ),
      );
      fields.push(
        createField(
          l10n.t('Hit mesh'),
          text(l10n.t('{0} triangles', character.hitTriangles)),
          action(l10n.t('Edit on the stage'), () => {
            editHitMesh(character.id);
            showSideTab('inspector');
            showDrawing();
          }),
        ),
        createSection(l10n.t('State records ({0})', character.records.length)),
        records,
        createSection(l10n.t('Actions ({0})', actions.length)),
        ...actions,
        ...(state.clipboard.script !== undefined
          ? [action(l10n.t('Paste script'), () => vscode.postMessage({ kind: 'pasteScript', to: { kind: 'button', id: character.id, condition: 0x8 } }))]
          : []),
        addMenu(l10n.t('Add block'), addChoices('button'), (id) =>
          id === 'script'
            ? addScript(
                { kind: 'button', id: character.id, condition: 0x8 },
                `#${character.id} on ${formatBitNames(0x8, BUTTON_CONDITIONS)}`,
              )
            : pickCharacter(l10n.t('Show which character in the button?'), character.id, (shown) =>
                send({
                  kind: 'addButtonRecord',
                  id: character.id,
                  depth,
                  character: shown,
                  flags: BUTTON_STATES[0][1],
                }),
              ),
        ),
      );
      break;
    }
    case 'movie':
      fields.push(...movieBody(character));
      break;
    case 'placeholder':
      fields.push(...importSource(character));
      break;
    default:
      break;
  }
  return fields;
};

const flowOf = (
  frames: Frame[],
  behaviour: Behaviour | undefined,
): HTMLElement | undefined => {
  if (!behaviour?.commands.length) {
    return behaviour?.conditional
      ? text(l10n.t('branches; see the script'))
      : undefined;
  }

  const element = document.createElement('span');

  element.className = 'bk-flow';
  element.append(
    ...behaviour.commands.map((command) => {
      const on = command.target.length ? l10n.t(' on {0}', command.target.join('.')) : '';

      if (command.op !== 'goto') {
        return text(`${command.op}()${on}`);
      }

      const name = `${command.play ? 'gotoAndPlay' : 'gotoAndStop'}(${command.label !== undefined ? `"${command.label}"` : command.frame})${on}`;
      const to =
        command.target.length || command.label === undefined
          ? command.frame
          : frames.findIndex((frame) =>
              frame.items.some(
                (item) =>
                  item.type === 'frameLabel' &&
                  item.label.toLowerCase() === command.label!.toLowerCase(),
              ),
            );

      return command.target.length || to === undefined || to < 0
        ? text(name)
        : action(`${name} → ${to}`, () =>
            window.dispatchEvent(new CustomEvent(GO_TO_FRAME, { detail: to })),
          );
    }),
  );
  return element;
};

const frameBlock = (character: Character): HTMLElement => {
  const frames = getFrames(movie(), character);
  const frame = frames[state.frame];
  const timeline = character.id;
  const items = frame?.items ?? [];
  const list = reorderList(document.createElement('div'), (from, to) =>
    send({ kind: 'moveItem', timeline, frame: state.frame, from, to }),
  );
  const flow = (block: number) => flowOf(frames, movie().behaviours[block]);

  list.append(
    ...items.map((item, index) =>
      frameItemBlock(item, {
        timeline,
        frame: state.frame,
        index,
        count: items.length,
        flow,
      }),
    ),
  );

  const add = (id: string) => {
    const at = { timeline, frame: state.frame };

    if (id === 'placement') {
      placeExisting(true);
    } else if (id === 'frameLabel') {
      send({ kind: 'addFrameLabel', ...at, label: 'label' });
    } else if (id === 'background') {
      send({ kind: 'addBackgroundColor', ...at, color: 0xff000000 });
    } else {
      addScript({ kind: 'frame', ...at }, `#${timeline} frame ${state.frame}`);
    }
  };

  return blockCard({
    key: `frame:${timeline}:${state.frame}`,
    kind: 'frame',
    title: l10n.t('Frame {0}', state.frame),
    summary: `${formatCount(items.length, l10n.t('item'), l10n.t('items'))}`,
    open: true,
    body: () => [
      list,
      addMenu(l10n.t('Add block'), addChoices('frame'), add),
      action(l10n.t('Add frame'), () => send({ kind: 'addFrame', timeline })),
      ...(state.clipboard.script !== undefined
        ? [action(l10n.t('Paste script'), () => vscode.postMessage({ kind: 'pasteScript', to: { kind: 'frame', timeline, frame: state.frame } }))]
        : []),
    ],
  });
};

export const showDetails = (): void => {
  const character = movie().characters[state.selected];
  const shown = resolve(movie(), state.selected);
  const frames = shown ? getFrames(shown.movie, shown.character) : [];
  const labels = frames.flatMap((frame, index) =>
    frame.items.flatMap((item) =>
      item.type === 'frameLabel' ? [index + ':' + item.label] : [],
    ),
  );
  const editable = !['movie', 'placeholder', 'unknown'].includes(
    character.type,
  );
  const hasTimeline = character.type === 'sprite' || character.type === 'movie';

  frameInput.max = String(Math.max(0, frames.length - 1));
  frameInput.disabled = frames.length < 2;
  frameInput.title = labels.length ? 'labels ' + labels.join(', ') : '';
  state.frame = Math.min(state.frame, Math.max(0, frames.length - 1));

  const stack = document.createElement('div');
  const other = scriptsOutsideFrame(character);

  stack.className = 'bk-stack';

  const usedIn = shown ? createSymbolUses(shown.movie, shown.id) : undefined;

  if (usedIn) {
    stack.append(usedIn);
  }
  stack.append(
    blockCard({
      key: `character:${character.id}`,
      kind: kindOfCharacter(character),
      title: describeCharacter(character),
      summary: 'record at 0x' + character.offset.toString(16),
      open: true,
      onDuplicate: ['movie', 'unknown'].includes(character.type)
        ? undefined
        : (button) => {
            const choices = symbolCopyEntries(character.id);

            if (button) {
              openMenu(choices, { below: button }, button);
            } else {
              vscode.postMessage({ kind: 'copySymbol', mode: 'symbol', character: character.id });
            }
          },
      onRemove: editable
        ? () =>
            vscode.postMessage({ kind: 'removeCharacter', id: character.id })
        : undefined,
      body: () => characterBody(character),
    }),
  );
  if (hasTimeline) {
    stack.append(frameBlock(character));
  }
  if (other.length) {
    stack.append(
      blockCard({
        key: `scripts:${character.id}`,
        kind: 'script',
        title: l10n.t('Scripts in other frames'),
        summary: String(other.length),
        body: () => other.map((site) => scriptBlock(site)),
      }),
    );
  }
  details.replaceChildren(stack);
};

details.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && event.target instanceof HTMLElement) {
    event.target
      .closest('.bk')
      ?.querySelector<HTMLElement>('.bk-head')
      ?.focus();
  }
});
