import { l10n } from '../../core/l10n';
import type { FxListDef, FxListEntry } from '../../formats/particles/particleIni';
import { NUGGET_DELAY_FRAMES_PER_MS, STEP_HZ } from '../../formats/particles/particleSimulation';
import { getEffectLength } from '../../formats/particles/fxEffects';
import { element } from '../shared/element';
import { followPointer } from '../shared/followPointer';
import { getEntryStartFrames, getNuggetDurationFrames, getPlannedFrames } from '../shared/fxListTiming';
import { pageSoundPlayer } from '../shared/pageSoundPlayer';
import { formatFieldNumber } from './chooseFieldControl';
import { edit, findDefinition, post, select, state } from './page';
import { definitions, getWorld, setPlayList } from './preview';
import { endPreview } from './schedulePreview';
import { readCanvasTheme, withAlpha } from '../shared/readCanvasTheme';

const ROW = 20;
const LABEL = 150;
const PAD = 6;

const muted = new Set<number>();
let solo: number | undefined;
let canvas: HTMLCanvasElement;
let clear: HTMLButtonElement;
let soundsBox: HTMLInputElement;
let soundFrame = 0;

const getRootList = (): FxListDef | undefined => {
  const root = findDefinition(state.effect?.root);

  return root?.kind === 'fxList' ? definitions.findFxList(root.name) : undefined;
};

const isHeard = (module: number) => (solo !== undefined ? module === solo : !muted.has(module));

const isPlayed = (entry: FxListEntry) => isHeard(entry.module);

const playList = (list: FxListDef): FxListDef => ({
  ...list,
  entries: list.entries.map((entry) => (isPlayed(entry) ? entry : { ...entry, isMuted: true })),
  sounds: list.sounds.filter((sound) => isHeard(sound.module)),
  effects: list.effects.filter((effect) => isHeard(effect.module)),
});

const getSpanFrames = (list: FxListDef) => Math.max(getPlannedFrames(list, definitions), getWorld().frame + STEP_HZ / 2);

const describeEntry = (entry: FxListEntry): string =>
  entry.kind === 'particleSystem'
    ? (entry.nugget.count > 1 ? `${entry.nugget.count}× ` : '') + entry.nugget.system
    : entry.kind === 'sound'
      ? `♪ ${entry.sound.name}`
      : entry.effect.fxList ?? entry.effect.slot;

export const drawTimeline = (): void => {
  const list = getRootList();

  if (!canvas || !list) {
    return;
  }

  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = PAD * 2 + Math.max(1, list.entries.length) * ROW + 12;

  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.height = `${height}px`;
  }

  const ctx = canvas.getContext('2d')!;
  const world = getWorld();
  const frames = getSpanFrames(list);
  const x = (frame: number) => LABEL + (Math.min(frame, frames) / frames) * (width - LABEL - PAD);
  const rootId = state.effect?.root;
  const nuggets = findDefinition(rootId)?.nuggets ?? [];
  const alive = new Set(world.systems.filter((system) => system.particles.length).map((system) => system.name.toLowerCase()));

  const theme = readCanvasTheme();

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, width, height);
  ctx.font = '11px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = theme.muted;
  for (let second = 0; second * STEP_HZ <= frames; second++) {
    const at = x(second * STEP_HZ);

    ctx.fillRect(at, PAD, 1, list.entries.length * ROW);
    ctx.fillText(l10n.t('{0}s', second), at + 2, height - 8);
  }
  list.entries.forEach((entry, index) => {
    const top = PAD + index * ROW;
    const isOff = !isPlayed(entry);
    const isSelected = state.selection?.definition === rootId && state.selection?.block === nuggets[index]?.line;

    if (isSelected) {
      ctx.fillStyle = theme.selection;
      ctx.fillRect(0, top, width, ROW);
    }
    ctx.fillStyle = isOff ? theme.muted : theme.foreground;
    ctx.fillText(describeEntry(entry), 6, top + ROW / 2, LABEL - 12);

    const { early, late } = getEntryStartFrames(entry);

    if (entry.kind === 'particleSystem') {
      const length = getNuggetDurationFrames(entry.nugget, definitions);

      if (length === undefined) {
        ctx.fillStyle = theme.error;
        ctx.fillText(l10n.t('not found'), x(early) + 2, top + ROW / 2);
        return;
      }
      ctx.fillStyle = isOff ? theme.faint : alive.has(entry.nugget.system.toLowerCase()) ? theme.yellow : withAlpha(theme.yellow, 0.5);
      ctx.fillRect(x(early), top + 4, Math.max(2, x(late + length) - x(early)), ROW - 8);
      if (late > early) {
        ctx.fillStyle = withAlpha(theme.background, 0.45);
        ctx.fillRect(x(early), top + 4, x(late) - x(early), ROW - 8);
      }
    } else {
      const length = entry.kind === 'effect' ? (getEffectLength(entry.effect) / 1000) * STEP_HZ : 0;

      ctx.fillStyle = entry.kind === 'sound' ? theme.green : theme.blue;
      ctx.fillRect(x(early), top + 4, length ? x(early + length) - x(early) : 2, ROW - 8);
    }
  });
  ctx.fillStyle = theme.accent;
  ctx.fillRect(x(world.frame), PAD - 2, 2, list.entries.length * ROW + 4);
  playDueSounds(list);
};

const playDueSounds = (list: FxListDef) => {
  const frame = getWorld().frame;

  if (!soundsBox.checked) {
    soundFrame = frame;
    return;
  }
  if (frame < soundFrame) {
    soundFrame = -1;
  }
  if (soundFrame < 0) {
    list.sounds.forEach((sound) => pageSoundPlayer.request(sound.name, post));
  }
  soundFrame = frame;
};

const replay = () => {
  setPlayList(playList);
  clear.disabled = !muted.size && solo === undefined;
  listeners.forEach((listener) => listener());
};

const listeners: (() => void)[] = [];

export const onPlayedChange = (listener: () => void): void => {
  listeners.push(listener);
};

export const getNuggetState = (index: number): { isMuted: boolean; isSolo: boolean } => ({ isMuted: muted.has(index), isSolo: solo === index });

export const toggleMute = (index: number): void => {
  if (!muted.delete(index)) {
    muted.add(index);
  }
  replay();
};

export const toggleSolo = (index: number): void => {
  solo = solo === index ? undefined : index;
  replay();
};

const writeDelay = (index: number, low: number, high: number, isPreview: boolean) => {
  const root = findDefinition(state.effect?.root);
  const nugget = root?.nuggets[index];

  if (!root || !nugget) {
    return;
  }

  const field = nugget.fields.find((each) => each.name.toLowerCase() === 'initialdelay');
  const value = `${formatFieldNumber(low)} ${formatFieldNumber(high)}`;
  const place = { definition: root.id, block: nugget.line, field: 'InitialDelay', line: field?.line };

  if (isPreview) {
    post({ kind: 'previewField', ...place, value });
  } else {
    edit({ kind: 'setField', ...place, value });
  }
};

let title: HTMLElement;
let soundsLabel: HTMLElement;

export const createTimeline = (root: HTMLElement, playback: HTMLElement) => {
  const head = element('div', undefined, 'fx-timeline-head');

  title = element('span', l10n.t('Timeline'), 'title');
  soundsLabel = element('label');

  canvas = element('canvas');
  clear = element('button', l10n.t('Play all'));
  soundsBox = element('input');
  soundsBox.type = 'checkbox';
  soundsBox.addEventListener('change', () => soundsBox.checked && pageSoundPlayer.unlock());
  soundsLabel.title = l10n.t('Play the Sound nuggets as the list fires; off until ticked');
  soundsLabel.append(soundsBox, ` ${l10n.t('Play sounds')}`);
  clear.title = l10n.t('Unmute every nugget');
  clear.disabled = true;
  clear.addEventListener('click', () => {
    muted.clear();
    solo = undefined;
    replay();
  });
  canvas.title = l10n.t('Press a name to mute it, Shift to play it alone; drag a bar to move its InitialDelay');
  head.append(title, playback, clear, soundsLabel);
  root.append(head, canvas);

  canvas.addEventListener('pointerdown', (event) => {
    const list = getRootList();
    const box = canvas.getBoundingClientRect();
    const index = Math.floor((event.clientY - box.top - PAD) / ROW);
    const entry = list?.entries[index];
    const rootDefinition = findDefinition(state.effect?.root);

    if (!entry || !rootDefinition) {
      return;
    }

    const nugget = rootDefinition.nuggets[index];

    if (nugget) {
      select({ definition: rootDefinition.id, block: nugget.line });
    }
    if (event.clientX - box.left < LABEL) {
      if (entry.kind === 'sound') {
        pageSoundPlayer.press(entry.sound.name, event, post);
        return;
      }
      if (event.shiftKey) {
        toggleSolo(entry.module);
      } else {
        toggleMute(entry.module);
      }
      return;
    }
    if (entry.kind !== 'particleSystem') {
      return;
    }

    const { low: startLow, high: startHigh } = entry.nugget.initialDelay;
    const startX = event.clientX;
    let moved = 0;
    const writeMoved = (isPreview: boolean) => {
      const low = Math.max(0, startLow + moved);

      writeDelay(index, low, Math.max(low, startHigh + (low - startLow)), isPreview);
    };

    followPointer(
      (pointer) => {
        const list = getRootList();

        if (!list) {
          return;
        }

        const span = getSpanFrames(list) / NUGGET_DELAY_FRAMES_PER_MS;

        moved = Math.round((((pointer.clientX - startX) / (canvas.clientWidth - LABEL - PAD)) * span) / 10) * 10;
        writeMoved(true);
      },
      (_ended, isCancelled) => {
        if (moved && !isCancelled) {
          writeMoved(false);
        } else if (moved) {
          endPreview();
        }
      },
      { element: canvas, pointerId: event.pointerId },
    );
  });
};

export const refreshTimeline = (root: HTMLElement, isNewEffect: boolean): void => {
  const hasList = !!getRootList();

  title.textContent = hasList ? l10n.t('Timeline') : l10n.t('Playback');
  canvas.hidden = clear.hidden = soundsLabel.hidden = !hasList;
  if (isNewEffect) {
    muted.clear();
    solo = undefined;
    clear.disabled = true;
    setPlayList(playList);
    listeners.forEach((listener) => listener());
  }
};
