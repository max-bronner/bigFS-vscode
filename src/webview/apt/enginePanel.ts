import {
  BACKDROP_CALL,
  BACKDROP_KEY,
  findEngineImage,
} from '../../game/apt/engineImages';
import {
  findBindingSuggestion,
  findExternSuggestion,
  findImageSuggestion,
  findParameterSuggestion,
} from '../../game/apt/engineSuggestions';
import { toPathKey } from './avm/engine';
import type { FunctionEntry, ReadValue, Seen } from './avm/engine';
import { AsObject } from './avm/value';
import type { Value } from './avm/value';
import { createButton, byId, createHeading, createInput, createRow } from './dom';
import { createSoundButton } from '../shared/createSoundButton';
import { pageSoundPlayer } from '../shared/pageSoundPlayer';
import { engine, onEngineChange, postSoundRequest, saveAnswers } from './engineState';
import { currentGadgets } from './gadgets';
import { listBindings, writeBinding } from './gadgetModel';
import { getImageKey } from './imageSurface';
import { currentPlayer, play, render, view } from './stage';
import { suggestFrom } from './suggestingInput';
import { l10n } from '../../core/l10n';

const panel = byId('engine');
const count = byId('engine-count');
let restart = () => {};
let filter = '';
const drafts = new Map<string, string>();
let isPressing = false;
const MAX_ROWS = 150;

export const onEngineRestart = (run: () => void): void => {
  restart = run;
};

const text = (value: string, className = '') => {
  const element = document.createElement('span');

  element.textContent = value;
  element.className = className;
  return element;
};

const preview = (value: Value): string => {
  if (value instanceof AsObject) {
    return value.kind.type === 'clip'
      ? l10n.t('clip {0}', value.kind.instance.name ?? value.kind.instance.path)
      : value.kind.type === 'array'
        ? 'array'
        : value.kind.type === 'plain'
          ? 'object'
          : 'function';
  }

  const shown =
    typeof value === 'string' ? JSON.stringify(value) : String(value);

  return shown.length > 40 ? `${shown.slice(0, 40)}…` : shown;
};

const changed = (apply: () => void) => {
  apply();
  saveAnswers();
  render();
};

const callRow = (entry: FunctionEntry) => {
  const called = engine.repeatedCalls.get(entry.path.toLowerCase());
  const fields = entry.params.map((param, at) => {
    const draftKey = `${entry.path}#${at}`;
    const field = createInput(
      drafts.get(draftKey) ?? called?.[at] ?? '',
      () => {},
      'line',
    );

    field.addEventListener('input', () => drafts.set(draftKey, field.value));

    const suggestion = findParameterSuggestion(entry.name, param);

    field.placeholder = param;
    field.classList.add('short');
    if (suggestion) {
      suggestFrom(field, suggestion);
    }
    return field;
  });

  const row = document.createElement('div');
  const name = text(entry.path, 'name');
  const parameters = document.createElement('span');

  row.className = 'engine-call';
  name.title = `${entry.path}(${entry.params.join(', ')})`;
  parameters.className = 'arguments';
  parameters.append(...fields);
  row.append(
    name,
    parameters,
    createButton(l10n.t('Call'), () => {
      const result = engine.invokeAndRepeat(
        entry,
        fields.map((field) => field.value),
      );

      saveAnswers();
      if (!view.playing) {
        play(true);
      }
      render();
      panel
        .querySelector('.engine-result')
        ?.replaceChildren(
          result === undefined
            ? ''
            : l10n.t('{0} returned {1}', entry.name, preview(result)),
        );
    }),
  );
  return row;
};

const overrideField = (
  current: string,
  placeholder: string,
  set: (value: string) => void,
) => {
  const field = createInput(current, (value) => changed(() => set(value)), 'line');

  field.placeholder = placeholder;
  return field;
};

const valueRow = (read: ReadValue) =>
  createRow(
    read.name,
    overrideField(
      engine.overrides.get(toPathKey(read.name)) ?? '',
      preview(read.value),
      (value) => engine.override(read.name, value),
    ),
    text(
      read.found ? l10n.t('read {0}×', read.count) : l10n.t('read {0}×, never set', read.count),
      'muted',
    ),
  );

const externField = (name: string, placeholder: string) => {
  const field = overrideField(
    engine.externOverrides.get(name.toLowerCase()) ?? '',
    placeholder,
    (value) => engine.overrideExtern(name, value),
  );
  const suggestion = findExternSuggestion(name);

  if (suggestion) {
    suggestFrom(field, suggestion);
  }
  return field;
};

const externRow = (seen: Seen) =>
  createRow(
    seen.name,
    externField(
      seen.name,
      engine.externWrites.get(seen.name.toLowerCase())?.value ?? l10n.t('not set'),
    ),
    text(l10n.t('extern · read {0}×', seen.count), 'muted'),
  );

const callReturnRow = (seen: Seen) => {
  const field = createInput(
    engine.returns.get(seen.name.toLowerCase()) ?? '',
    (value) =>
      changed(() =>
        value.trim()
          ? engine.returns.set(seen.name.toLowerCase(), value)
          : engine.returns.delete(seen.name.toLowerCase()),
      ),
    'line',
  );

  field.placeholder = l10n.t('returns');
  return createRow(
    seen.name,
    field,
    text(
      l10n.t('{0}× · last ({1})', seen.count, (seen.last ?? []).map((arg) => JSON.stringify(arg)).join(', ')),
      'muted',
    ),
  );
};

const imageFields = (key: string) => {
  const supplied = findEngineImage(key);
  const suggestion = findImageSuggestion(key);
  const field = overrideField(
    engine.imageOverrides.get(key.toLowerCase()) ?? '',
    supplied?.image ?? l10n.t('MappedImage, or file.tga'),
    (value) => engine.overrideImage(key, value),
  );

  if (suggestion) {
    suggestFrom(field, suggestion);
  }
  return [field, text(supplied ? `${key}: ${supplied.basis}` : key, 'muted')];
};

const gadgetRows = () => {
  const gadgets = currentGadgets().filter((each) =>
    matches(`${each.path ?? each.instance.path} ${each.kind} ${each.type ?? ''}`),
  );

  return [
    createHeading(l10n.t('Gadgets')),
    ...(gadgets.length
      ? limited(gadgets, (gadget) => {
          const where = gadget.path ?? l10n.t('{0} (unnamed)', gadget.instance.path);
          const bound = listBindings(currentPlayer(), engine, gadget);

          return createRow(
            where,
            text(
              gadget.kind === 'unknown'
                ? l10n.t('unknown _type {0}', gadget.type)
                : gadget.kind === 'image'
                  ? l10n.t('image {0}', gadget.imageName || gadget.imageMap)
                  : gadget.kind,
              'muted',
            ),
            ...bound.map(({ binding, value, overridden }) => {
              const field = overrideField(
                overridden
                  ? (engine.overrides.get(
                      toPathKey(`${gadget.path}.${binding.name}`),
                    ) ?? '')
                  : '',
                `${binding.name} = ${value}`,
                (typed) =>
                  writeBinding(currentPlayer(), engine, gadget, binding.name, typed),
              );

              const suggestion = findBindingSuggestion(binding.name);

              field.title = binding.name;
              if (suggestion) {
                suggestFrom(field, suggestion);
              }
              return field;
            }),
            ...(gadget.kind === 'image' ? imageFields(getImageKey(gadget)) : []),
          );
        })
      : [text(l10n.t('No gadget surface (_type, _Load, _imageName) yet.'), 'muted')]),
    ...(engine.calls.has(BACKDROP_CALL.toLowerCase())
      ? [createRow(l10n.t('Shell background'), ...imageFields(BACKDROP_KEY))]
      : []),
  ];
};

const soundRows = () => {
  const toggle = document.createElement('input');

  toggle.type = 'checkbox';
  toggle.checked = engine.playMovieSounds;
  toggle.onchange = () => {
    engine.playMovieSounds = toggle.checked;
    if (toggle.checked) {
      pageSoundPlayer.unlock();
    }
  };

  const label = document.createElement('label');

  label.append(toggle, l10n.t(' Play movie sounds'));
  return [
    createHeading(l10n.t('Sounds the movie asks for')),
    createRow('', label),
    ...(engine.sounds.size
      ? [...engine.sounds.values()].map((each) =>
          createRow(
            each.event,
            createSoundButton(each.event, postSoundRequest),
            text(`${each.count}×`, 'muted'),
          ),
        )
      : [text(l10n.t('No PlaySound call yet.'), 'muted')]),
  ];
};

const addRow = () => {
  const name = createInput('', () => {}, 'line');
  const value = createInput('', () => {}, 'line');

  name.placeholder = l10n.t('path from _root, or extern.Key');
  value.placeholder = l10n.t('value');
  return createRow(
    l10n.t('Override'),
    name,
    value,
    createButton(l10n.t('Set'), () => {
      if (name.value.trim()) {
        changed(() => engine.override(name.value.trim(), value.value));
      }
    }),
  );
};

const matches = (name: string) =>
  !filter || name.toLowerCase().includes(filter);

const limited = <T>(items: T[], make: (item: T) => HTMLElement) => [
  ...items.slice(0, MAX_ROWS).map(make),
  ...(items.length > MAX_ROWS
    ? [
        text(
          l10n.t('… and {0} more; narrow them with the filter', items.length - MAX_ROWS),
          'muted',
        ),
      ]
    : []),
];

export const showEngine = (): void => {
  const active = document.activeElement;

  if (
    isPressing ||
    (active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement) &&
    panel.contains(active)
  ) {
    return;
  }

  const functions = [...engine.functions.values()].filter((each) =>
    matches(each.path),
  );
  const entries = functions.filter((each) => each.engineOnly);
  const others = functions.filter((each) => !each.engineOnly);
  const overridden = (name: string) => engine.overrides.has(toPathKey(name));
  const reads = [...engine.reads.values()]
    .filter((each) => matches(each.name))
    .sort(
      (a, b) =>
        Number(overridden(b.name)) - Number(overridden(a.name)) ||
        Number(a.found) - Number(b.found) ||
        a.name.localeCompare(b.name),
    );
  const externs = [...engine.externs.values()].filter((each) =>
    matches(each.name),
  );
  const calls = [...engine.calls.values()].filter((each) => matches(each.name));
  const unseen = [...engine.overrides.keys()].filter(
    (key) => !engine.reads.has(key) && matches(key),
  );
  const unseenExterns = [...engine.externOverrides.keys()].filter(
    (key) => !engine.externs.has(key) && matches(key),
  );
  const written = [...engine.externWrites.values()].filter((each) =>
    matches(each.name),
  );
  const more = document.createElement('details');
  const summary = document.createElement('summary');

  summary.textContent = l10n.t('Other functions the movie defines ({0})', others.length);
  more.append(summary, ...limited(others, callRow));

  const search = createInput(filter, () => {}, 'line');

  search.placeholder = l10n.t('filter by name');
  search.oninput = () => {
    filter = search.value.trim().toLowerCase();
  };
  search.onchange = () => {
    search.blur();
    showEngine();
  };

  const found = l10n.t('{0} overrides · {1} entry points · {2} values read · {3} calls', engine.overrides.size + engine.externOverrides.size + engine.imageOverrides.size, entries.length, engine.reads.size, engine.calls.size);

  count.textContent = entries.length ? String(entries.length) : '';
  count.parentElement!.title = l10n.t('What the movie\'s code reached for in the engine: {0}', found);

  const foundLine = text(found, 'muted');

  foundLine.id = 'engine-summary';
  panel.replaceChildren(
    foundLine,
    createRow('', search),
    createHeading(l10n.t('Called by the engine')),
    ...(entries.length
      ? limited(entries, callRow)
      : [
          text(
            l10n.t('No function only the engine calls has been defined yet.'),
            'muted',
          ),
        ]),
    ...(others.length ? [more] : []),
    text('', 'engine-result muted'),
    createHeading(l10n.t('Values')),
    text(
      l10n.t('An override wins over what the movie holds, from the next read.'),
      'muted',
    ),
    addRow(),
    ...unseen.map((key) =>
      createRow(
        key,
        overrideField(engine.overrides.get(key) ?? '', '', (value) =>
          engine.override(key, value),
        ),
        text(l10n.t('not read yet'), 'muted'),
      ),
    ),
    ...unseenExterns.map((key) =>
      createRow(key, externField(key, ''), text(l10n.t('extern · not read yet'), 'muted')),
    ),
    ...limited(externs, externRow),
    ...limited(written, (each) =>
      createRow(
        each.name,
        text(each.value),
        text(l10n.t('extern · written by the movie'), 'muted'),
      ),
    ),
    ...limited(reads, valueRow),
    ...gadgetRows(),
    ...soundRows(),
    createHeading(l10n.t('Calls to the engine')),
    ...(calls.length
      ? limited(calls, callReturnRow)
      : [text(l10n.t('No call to the engine yet.'), 'muted')]),
    createRow(
      '',
      createButton(l10n.t('Restart with these overrides'), () => {
        restart();
        if (engine.repeatedCalls.size && !view.playing) {
          play(true);
        }
      }),
      createButton(l10n.t('Clear overrides'), () => changed(() => engine.clear())),
    ),
  );
};

onEngineChange(showEngine);
panel.addEventListener('pointerdown', () => {
  isPressing = true;
});
window.addEventListener('pointerup', () => {
  if (isPressing) {
    isPressing = false;
    setTimeout(showEngine, 0);
  }
});
panel.addEventListener('focusout', () => setTimeout(showEngine, 0));
