import { l10n } from '../../core/l10n';
import type { EffectField } from '../../game/fx/composedEffect';
import { MAX_KEYS } from '../../formats/particles/particleKeys';
import type { KeyKind, KeyValue } from '../../formats/particles/particleKeys';
import { createColourPicker } from '../shared/createColourPicker';
import { element } from '../shared/element';
import { followPointer } from '../shared/followPointer';
import { drawCurveGrid, sampleKeys } from '../shared/lifetimeCurves';
import { readColourValue, readRangeValue } from './chooseFieldControl';
import { edit } from './page';
import { dropScheduledPreview, endPreview, schedulePreview } from './schedulePreview';
import { readCanvasTheme, withAlpha } from '../shared/readCanvasTheme';

type ColourKey = Extract<KeyValue, { rgb: unknown }>;
type AlphaKey = Extract<KeyValue, { min: number }>;

const PAD = 8;
const KEY_HIT = 7;

const selectedKeys = new Map<string, number>();

export const readKeys = (fields: readonly EffectField[], kind: KeyKind): KeyValue[] =>
  fields
    .filter((field) => field.value !== undefined && new RegExp(`^${kind}\\d+$`, 'i').test(field.name))
    .sort((a, b) => Number(a.name.slice(kind.length)) - Number(b.name.slice(kind.length)))
    .map((field): KeyValue => {
      const tokens = field.value!.trim().split(/\s+/);
      const frame = Number(tokens[tokens.length - 1]) || 0;

      if (kind === 'Color') {
        return { rgb: readColourValue(field.value), frame };
      }

      const [min, max] = readRangeValue(tokens.slice(0, -1).join(' ')) ?? [0, 0];

      return { min, max, frame };
    });

const listReadKeys = <Key extends KeyValue>(keys: readonly Key[]): Key[] => {
  const read: Key[] = [];

  for (const key of keys) {
    if (!read.length || key.frame > read[read.length - 1].frame) {
      read.push(key);
    } else {
      break;
    }
  }
  return read;
};

const makeCanvas = (height: number, width: number) => {
  const canvas = element('canvas');
  const ratio = window.devicePixelRatio || 1;

  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.style.height = `${height}px`;

  const ctx = canvas.getContext('2d')!;

  ctx.scale(ratio, ratio);
  return { canvas, ctx };
};

const previewKeys = (definition: string, keyKind: KeyKind, keys: KeyValue[]) => schedulePreview({ kind: 'previewKeys', definition, keyKind, keys });

const writeKeys = (definition: string, keyKind: KeyKind, keys: KeyValue[]) => {
  dropScheduledPreview();
  edit({ kind: 'setKeys', definition, keyKind, keys });
};

const clampFrame = (keys: readonly KeyValue[], index: number, frame: number) => {
  if (index === 0) {
    return keys[0].frame;
  }

  const low = keys[index - 1].frame + 1;
  const high = keys[index + 1] ? keys[index + 1].frame - 1 : Number.POSITIVE_INFINITY;

  return Math.round(Math.max(low, Math.min(high, frame)));
};

const createKeyButtons = (definition: string, keyKind: KeyKind, keys: KeyValue[], span: number, sampleAt: (frame: number) => KeyValue) => {
  const selectedKey = `${definition}:${keyKind}`;
  const at = Math.min(selectedKeys.get(selectedKey) ?? 0, Math.max(0, keys.length - 1));
  const add = element('button', l10n.t('+ Key'));
  const remove = element('button', l10n.t('− Key'), 'key-remove');

  add.title = l10n.t('Add a key after the selected one');
  add.disabled = keys.length >= MAX_KEYS;
  add.addEventListener('click', () => {
    const here = keys[at]?.frame ?? 0;
    const next = keys[at + 1]?.frame;
    const frame = keys.length ? (next !== undefined ? Math.round((here + next) / 2) : Math.round(here + Math.max(1, (span - here) / 2))) : 0;

    if (next !== undefined && (frame <= here || frame >= next)) {
      return;
    }

    const added = [...keys];

    added.splice(keys.length ? at + 1 : 0, 0, { ...sampleAt(frame), frame });
    selectedKeys.set(selectedKey, keys.length ? at + 1 : 0);
    writeKeys(definition, keyKind, added);
  });
  remove.title = l10n.t('Remove the selected key');
  remove.disabled = !keys.length;
  remove.addEventListener('click', () => {
    const left = keys.filter((_, index) => index !== at);

    if (at === 0 && left[0]) {
      left[0] = { ...left[0], frame: 0 };
    }
    selectedKeys.set(selectedKey, Math.max(0, at - 1));
    writeKeys(definition, keyKind, left);
  });
  return [add, remove];
};

export const createColourKeyEditor = (definition: string, fields: readonly EffectField[], span: number, width: number): HTMLElement => {
  const root = element('div', undefined, 'key-editor');
  const selectedKey = `${definition}:Color`;
  let keys = readKeys(fields, 'Color') as ColourKey[];
  const strip = 22;
  const height = 36;
  const { canvas, ctx } = makeCanvas(height, width);
  const toX = (frame: number) => PAD + (frame / span) * (width - 2 * PAD);
  const toFrame = (x: number) => ((x - PAD) / (width - 2 * PAD)) * span;
  const channelAt = (channel: number, frame: number) =>
    sampleKeys(
      listReadKeys(keys).map((key) => ({ frame: key.frame, value: key.rgb[channel] })),
      frame,
    );

  const paint = () => {
    const selected = selectedKeys.get(selectedKey) ?? 0;
    const read = new Set(listReadKeys(keys));
    const theme = readCanvasTheme();

    ctx.clearRect(0, 0, width, height);
    for (let x = PAD; x < width - PAD; x++) {
      const frame = toFrame(x);

      ctx.fillStyle = `rgb(${[0, 1, 2].map((channel) => Math.round(channelAt(channel, frame))).join(',')})`;
      ctx.fillRect(x, 0, 1, strip);
    }
    ctx.strokeStyle = theme.muted;
    ctx.strokeRect(PAD - 0.5, 0.5, width - 2 * PAD + 1, strip - 1);
    keys.forEach((key, index) => {
      const x = toX(key.frame);

      ctx.beginPath();
      ctx.moveTo(x, strip);
      ctx.lineTo(x - 6, height - 1);
      ctx.lineTo(x + 6, height - 1);
      ctx.closePath();
      ctx.fillStyle = read.has(key) ? `rgb(${key.rgb.join(',')})` : theme.muted;
      ctx.fill();
      ctx.lineWidth = index === selected ? 2 : 1;
      ctx.strokeStyle = index === selected ? theme.accent : theme.background;
      ctx.stroke();
    });
  };

  canvas.title = l10n.t('Colour over the particle life: drag a key along it, pick its colour below');
  canvas.addEventListener('pointerdown', (event) => {
    const box = canvas.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * width;
    const hit = keys.findIndex((key) => Math.abs(toX(key.frame) - x) < KEY_HIT);

    if (hit < 0) {
      return;
    }
    const started = keys;

    selectedKeys.set(selectedKey, hit);
    picker.value = toColour(keys[hit]);
    paint();
    followPointer(
      (moved) => {
        const frame = clampFrame(keys, hit, toFrame(((moved.clientX - box.left) / box.width) * width));

        if (frame !== keys[hit].frame) {
          keys = keys.map((key, index) => (index === hit ? { ...key, frame } : key));
          paint();
          previewKeys(definition, 'Color', keys);
        }
      },
      (_ended, isCancelled) => {
        if (!isCancelled) {
          if (keys[hit].frame !== (readKeys(fields, 'Color')[hit]?.frame ?? keys[hit].frame)) {
            writeKeys(definition, 'Color', keys);
          }
          return;
        }
        keys = started;
        paint();
        endPreview();
      },
      { element: canvas, pointerId: event.pointerId },
    );
  });

  const toColour = (key: ColourKey | undefined) =>
    key ? { red: key.rgb[0] / 255, green: key.rgb[1] / 255, blue: key.rgb[2] / 255, alpha: 1 } : { red: 1, green: 1, blue: 1, alpha: 1 };
  const withColour = (colour: { red: number; green: number; blue: number }) => {
    const at = selectedKeys.get(selectedKey) ?? 0;

    return keys.map((key, index) =>
      index === at ? { ...key, rgb: [colour.red, colour.green, colour.blue].map((channel) => Math.round(channel * 255)) as ColourKey['rgb'] } : key,
    );
  };
  const picker = createColourPicker({
    value: toColour(keys[selectedKeys.get(selectedKey) ?? 0]),
    label: l10n.t('Colour of the selected key'),
    shouldCommitOnClose: true,
    onInput: (colour) => {
      keys = withColour(colour);
      paint();
      previewKeys(definition, 'Color', keys);
    },
    onChange: (colour) => writeKeys(definition, 'Color', withColour(colour)),
  });

  picker.element.disabled = !keys.length;
  paint();

  const tools = element('div', undefined, 'key-tools');

  tools.append(
    picker.element,
    element('span', l10n.t('{0} keys', keys.length), 'muted'),
    ...createKeyButtons(definition, 'Color', keys, span, (frame) => ({ rgb: [0, 1, 2].map((channel) => Math.round(channelAt(channel, frame))) as ColourKey['rgb'], frame })),
  );
  root.append(canvas, tools);
  return root;
};

export const createAlphaKeyEditor = (definition: string, fields: readonly EffectField[], span: number, width: number): HTMLElement => {
  const root = element('div', undefined, 'key-editor');
  const selectedKey = `${definition}:Alpha`;
  let keys = readKeys(fields, 'Alpha') as AlphaKey[];
  const height = 80;
  const { canvas, ctx } = makeCanvas(height, width);
  const toX = (frame: number) => PAD + (frame / span) * (width - 2 * PAD);
  const toFrame = (x: number) => ((x - PAD) / (width - 2 * PAD)) * span;
  const toY = (value: number) => PAD + (1 - value) * (height - 2 * PAD);
  const fromY = (y: number) => Math.max(0, Math.min(1, 1 - (y - PAD) / (height - 2 * PAD)));
  const endAt = (end: 'min' | 'max', frame: number) =>
    sampleKeys(
      listReadKeys(keys).map((key) => ({ frame: key.frame, value: key[end] })),
      frame,
    );

  const paint = () => {
    const selected = selectedKeys.get(selectedKey) ?? 0;
    const read = new Set(listReadKeys(keys));

    const theme = readCanvasTheme();

    ctx.clearRect(0, 0, width, height);
    drawCurveGrid(ctx, width, height, PAD);
    ctx.beginPath();
    for (let x = PAD; x <= width - PAD; x++) {
      ctx.lineTo(x, toY(endAt('max', toFrame(x))));
    }
    for (let x = width - PAD; x >= PAD; x--) {
      ctx.lineTo(x, toY(endAt('min', toFrame(x))));
    }
    ctx.closePath();
    ctx.fillStyle = withAlpha(theme.blue, 0.3);
    ctx.fill();
    ctx.strokeStyle = theme.blue;
    ctx.stroke();
    keys.forEach((key, index) => {
      for (const end of ['min', 'max'] as const) {
        ctx.beginPath();
        ctx.arc(toX(key.frame), toY(key[end]), index === selected ? 5 : 4, 0, Math.PI * 2);
        ctx.fillStyle = read.has(key) ? (end === 'max' ? theme.foreground : theme.blue) : theme.muted;
        ctx.fill();
        ctx.strokeStyle = index === selected ? theme.accent : theme.background;
        ctx.stroke();
      }
    });
  };

  canvas.title = l10n.t('Alpha over the particle life: drag a point; Shift moves low and high together');
  canvas.addEventListener('pointerdown', (event) => {
    const box = canvas.getBoundingClientRect();
    const scaleX = width / box.width;
    const scaleY = height / box.height;
    const x = (event.clientX - box.left) * scaleX;
    const y = (event.clientY - box.top) * scaleY;
    const hit = keys
      .flatMap((key, index) => (['min', 'max'] as const).map((end) => ({ index, end, distance: Math.hypot(toX(key.frame) - x, toY(key[end]) - y) })))
      .filter((each) => each.distance < KEY_HIT + 2)
      .sort((a, b) => a.distance - b.distance)[0];

    if (!hit) {
      return;
    }

    const isTogether = event.shiftKey;
    const startKey = keys[hit.index];
    const started = keys;

    selectedKeys.set(selectedKey, hit.index);
    paint();

    let isMoved = false;

    followPointer(
      (moved) => {
        const value = Math.round(fromY((moved.clientY - box.top) * scaleY) * 100) / 100;
        const frame = clampFrame(keys, hit.index, toFrame((moved.clientX - box.left) * scaleX));
        const shift = value - startKey[hit.end];
        const changed: AlphaKey = isTogether
          ? { min: Math.max(0, Math.min(1, startKey.min + shift)), max: Math.max(0, Math.min(1, startKey.max + shift)), frame }
          : { ...startKey, [hit.end]: hit.end === 'min' ? Math.min(value, startKey.max) : Math.max(value, startKey.min), frame };

        isMoved = true;
        keys = keys.map((key, index) => (index === hit.index ? changed : key));
        paint();
        previewKeys(definition, 'Alpha', keys);
      },
      (_ended, isCancelled) => {
        if (!isCancelled) {
          if (isMoved) {
            writeKeys(definition, 'Alpha', keys);
          }
          return;
        }
        keys = started;
        paint();
        if (isMoved) {
          endPreview();
        }
      },
      { element: canvas, pointerId: event.pointerId },
    );
  });
  paint();

  const tools = element('div', undefined, 'key-tools');

  tools.append(
    element('span', l10n.t('{0} keys', keys.length), 'muted'),
    ...createKeyButtons(definition, 'Alpha', keys, span, (frame) => ({ min: endAt('min', frame), max: endAt('max', frame), frame })),
  );
  root.append(canvas, tools);
  return root;
};
