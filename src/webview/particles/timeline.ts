import type { FxListDef, FxListEntry, FxNugget } from '../../formats/particles/particleIni';
import type { NumericField } from '../../formats/particles/particleValueEdits';
import type { FxEffect } from '../../formats/particles/fxEffects';
import { getEffectLength } from '../../formats/particles/fxEffects';
import { getNuggetDelayFrames, NUGGET_DELAY_FRAMES_PER_MS, STEP_HZ } from '../../formats/particles/particleSimulation';
import { getNuggetDurationFrames, getPlannedFrames as getPlannedFramesOf } from '../shared/fxListTiming';
import { pageSoundPlayer } from '../shared/pageSoundPlayer';
import { $, library, post, state, world } from './page';
import { l10n } from '../../core/l10n';
import { readCanvasTheme, withAlpha } from '../shared/readCanvasTheme';

const container = $('timeline');
const ROW = 20;
const LABEL = 96;
const PAD = 6;

const muted = new Set<number>();
let solo: number | undefined;
let original: FxListDef | undefined;
let canvas: HTMLCanvasElement | undefined;
let drag:
  | { startX: number; delays: [string, number][] }
  | undefined;

const rootList = () =>
  state.scene?.root?.kind === 'fxList'
    ? state.scene.fxLists[state.scene.root.name.toLowerCase()]
    : undefined;

const definitions = {
  findSystem: (name: string) => library.systems.get(name.toLowerCase()),
  findFxList: (name: string) => library.fxLists.get(name.toLowerCase()),
};

const getDurationFrames = (nugget: Pick<FxNugget, 'system' | 'systemLife'>) => getNuggetDurationFrames(nugget, definitions);

const delayFields = (module: number): NumericField[] =>
  (state.scene?.fields ?? []).filter(
    (field) =>
      field.moduleIndex === module &&
      field.keyword.toLowerCase() === 'initialdelay',
  );

const isPlayed = (entry: FxListEntry) =>
  solo !== undefined
    ? entry.module === solo ||
      (entry.kind !== 'particleSystem' && !(entry.kind === 'effect' && entry.effect.fxList))
    : entry.kind !== 'particleSystem' || !muted.has(entry.module);

const playedList = (list: FxListDef): FxListDef => ({
  ...list,
  entries: list.entries.map((entry) =>
    isPlayed(entry) ? entry : { ...entry, isMuted: true },
  ),
});

export const applyMuting = (): void => {
  const list = rootList();

  original = list;
  if (list) {
    library.fxLists.set(list.name.toLowerCase(), playedList(list));
  }
};

const getPlannedFrames = (list: FxListDef) => getPlannedFramesOf(list, definitions);

const getSpanFrames = (list: FxListDef): number =>
  Math.max(getPlannedFrames(list), world.frame + STEP_HZ / 2);

export const getTimelineSeconds = (): number | undefined =>
  original && getPlannedFrames(original) / STEP_HZ;

export const listEffects = (): readonly FxEffect[] => original?.effects ?? [];

const drawNuggetRow = (
  ctx: CanvasRenderingContext2D,
  nugget: FxNugget,
  off: boolean,
  x: (frame: number) => number,
  top: number,
  width: number,
  alive: Map<string, number>,
): void => {
  const start = getNuggetDelayFrames(nugget.initialDelay.low);
  const late = getNuggetDelayFrames(nugget.initialDelay.high);
  const length = getDurationFrames(nugget);
  const live = alive.get(nugget.system.toLowerCase()) ?? 0;
  const theme = readCanvasTheme();

  ctx.fillStyle = off ? theme.muted : theme.foreground;
  ctx.fillText(
    (nugget.count > 1 ? `${nugget.count}× ` : '') + nugget.system,
    4,
    top + ROW / 2,
    LABEL - 8,
  );
  if (length === undefined) {
    ctx.fillStyle = theme.error;
    ctx.fillText(l10n.t('not found'), x(start) + 2, top + ROW / 2);
    return;
  }
  ctx.fillStyle = off ? theme.faint : live ? theme.yellow : withAlpha(theme.yellow, 0.45);
  ctx.fillRect(x(start), top + 4, x(late + length) - x(start), ROW - 8);
  if (late > start) {
    ctx.fillStyle = withAlpha(theme.background, 0.45);
    ctx.fillRect(x(start), top + 4, x(late) - x(start), ROW - 8);
  }
  if (!Number.isFinite(length)) {
    ctx.fillStyle = theme.background;
    ctx.fillText('→', width - PAD - 12, top + ROW / 2);
  }
};

const drawSoundRow = (
  ctx: CanvasRenderingContext2D,
  name: string,
  at: number,
  top: number,
): void => {
  const theme = readCanvasTheme();

  ctx.fillStyle = theme.green;
  ctx.fillText('▶', 4, top + ROW / 2);
  ctx.fillStyle = theme.foreground;
  ctx.fillText(name, 4 + PLAY_ZONE, top + ROW / 2, LABEL - 8 - PLAY_ZONE);
  ctx.fillStyle = theme.green;
  ctx.fillRect(at, top + 4, 2, ROW - 8);
};

const drawEffectRow = (
  ctx: CanvasRenderingContext2D,
  effect: FxEffect,
  x: (frame: number) => number,
  top: number,
  width: number,
): void => {
  const approximated = !!effect.approximation;
  const played = approximated || !!effect.fxList;
  const at = x(effect.delayFrames);
  const length = (getEffectLength(effect) / 1000) * STEP_HZ;
  const theme = readCanvasTheme();

  ctx.fillStyle = played ? theme.foreground : theme.muted;
  ctx.fillText(
    played ? effect.slot : l10n.t('{0} (not previewed)', effect.slot),
    4,
    top + ROW / 2,
    LABEL - 8,
  );
  ctx.fillStyle = approximated ? theme.blue : theme.muted;
  ctx.fillRect(
    at,
    top + 4,
    length ? x(effect.delayFrames + length) - at : 2,
    ROW - 8,
  );
  if (effect.detail) {
    ctx.fillStyle = theme.foreground;
    ctx.fillText(effect.detail, at + 6, top + ROW / 2, width - at - PAD - 6);
  }
};

export const drawTimeline = (): void => {
  const list = original;

  if (!list || !canvas) {
    return;
  }

  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const rows = list.entries.length;
  const height = PAD * 2 + Math.max(1, rows) * ROW + 12;

  if (canvas.width !== width * ratio || canvas.height !== height * ratio) {
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    canvas.style.height = `${height}px`;
  }

  const ctx = canvas.getContext('2d')!;
  const frames = getSpanFrames(list);
  const x = (frame: number) =>
    LABEL + (Math.min(frame, frames) / frames) * (width - LABEL - PAD);

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const theme = readCanvasTheme();

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, width, height);
  ctx.font = '11px sans-serif';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = theme.muted;
  for (let second = 0; second * STEP_HZ <= frames; second++) {
    const at = x(second * STEP_HZ);

    ctx.fillRect(at, PAD, 1, rows * ROW);
    ctx.fillText(l10n.t('{0}s', second), at + 2, height - 8);
  }

  const alive = new Map<string, number>();

  for (const system of world.systems) {
    const key = system.name.toLowerCase();

    alive.set(key, (alive.get(key) ?? 0) + system.particles.length);
  }

  list.entries.forEach((entry, index) => {
    const top = PAD + index * ROW;

    if (entry.kind === 'sound') {
      drawSoundRow(ctx, entry.sound.name, x(0), top);
    } else if (entry.kind === 'effect') {
      drawEffectRow(ctx, entry.effect, x, top, width);
    } else {
      drawNuggetRow(ctx, entry.nugget, !isPlayed(entry), x, top, width, alive);
    }
  });

  playDueSounds(list);

  const head = x(world.frame);

  ctx.fillStyle = theme.accent;
  ctx.fillRect(head, PAD - 2, 2, rows * ROW + 4);
};

const entryAt = (y: number): FxListEntry | undefined =>
  original?.entries[Math.floor((y - PAD) / ROW)];

let clearButton: HTMLButtonElement | undefined;
let soundsBox: HTMLInputElement | undefined;
let soundFrame = 0;

const PLAY_ZONE = 18;

export const skipDueSounds = (): void => {
  soundFrame = world.frame;
};

const playDueSounds = (list: FxListDef): void => {
  if (!soundsBox?.checked) {
    soundFrame = world.frame;
    return;
  }
  if (world.frame < soundFrame) {
    soundFrame = -1;
  }
  if (soundFrame < 0 && world.frame >= 0) {
    for (const sound of list.sounds) {
      pageSoundPlayer.request(sound.name, post);
    }
  }
  soundFrame = world.frame;
};

export const renderTimeline = (restart: () => void): void => {
  const list = rootList();

  if (!list) {
    container.replaceChildren();
    canvas = undefined;
    return;
  }
  applyMuting();
  if (canvas && clearButton) {
    clearButton.disabled = !muted.size && solo === undefined;
    return;
  }

  const view = document.createElement('canvas');
  const heading = document.createElement('div');
  const clear = document.createElement('button');
  const replay = () => {
    applyMuting();
    restart();
    clear.disabled = !muted.size && solo === undefined;
  };

  view.className = 'curve';
  view.style.width = '100%';
  view.title =
    l10n.t('Click a name to mute it, click ▶ on a sound row to hear it, shift-click to play it alone; drag a bar to move its InitialDelay');
  heading.className = 'curve-heading';
  heading.textContent = l10n.t('Timeline ');
  clear.textContent = l10n.t('Play all');
  clear.onclick = () => {
    muted.clear();
    solo = undefined;
    replay();
  };
  heading.append(clear);

  const soundsLabel = document.createElement('label');
  const sounds = document.createElement('input');

  sounds.type = 'checkbox';
  sounds.checked = false;
  sounds.onchange = () => {
    if (sounds.checked) {
      pageSoundPlayer.unlock();
    }
  };
  soundsLabel.title =
    l10n.t('Play each Sound nugget at its delay while the effect runs; off by default');
  soundsLabel.append(sounds, l10n.t(' Play sounds'));
  soundsBox = sounds;
  heading.append(' ', soundsLabel);

  view.addEventListener('pointerdown', (event) => {
    const box = view.getBoundingClientRect();
    const entry = entryAt(event.clientY - box.top);

    if (entry?.kind === 'sound') {
      if (event.clientX - box.left < LABEL) {
        pageSoundPlayer.press(entry.sound.name, event, post);
      }
      return;
    }
    if (entry?.kind !== 'particleSystem') {
      return;
    }

    const module = entry.module;

    if (event.clientX - box.left < LABEL) {
      if (event.shiftKey) {
        solo = solo === module ? undefined : module;
      } else if (!muted.delete(module)) {
        muted.add(module);
      }
      replay();
      return;
    }

    const delays = delayFields(module);

    if (!delays.length) {
      return;
    }
    view.setPointerCapture(event.pointerId);
    drag = {
      startX: event.clientX,
      delays: delays.map((field) => [
        field.id,
        state.scene?.values[field.id] ?? field.value,
      ]),
    };
  });
  view.addEventListener('pointermove', (event) => {
    if (!drag || !original) {
      return;
    }

    const width = view.clientWidth - LABEL - PAD;
    const ms =
      ((event.clientX - drag.startX) / width) *
      (getSpanFrames(original) / NUGGET_DELAY_FRAMES_PER_MS);

    for (const [id, value] of drag.delays) {
      const next = Math.max(0, Math.round((value + ms) / 10) * 10);

      if (state.scene) {
        state.scene.values[id] = next;
      }
      post({ kind: 'set', id, value: next });
    }
  });
  view.addEventListener('pointerup', () => (drag = undefined));
  canvas = view;
  clearButton = clear;
  clear.disabled = !muted.size && solo === undefined;
  container.replaceChildren(heading, view);
};
