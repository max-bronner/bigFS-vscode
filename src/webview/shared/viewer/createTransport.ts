import { element } from '../element';
import { advancePlayhead } from './advancePlayhead';
import type { SettingsSection } from '../createPreviewSettings';
import { SPEEDS } from './viewerSettings';
import type { ViewerSettings } from './viewerSettings';
import { l10n } from '../../../core/l10n';

const STEP_SECONDS = 1 / 30;

export interface TransportHooks {
  getLength(): number;
  isBusy(): boolean;
  canPlay(): boolean;
  describeTime(time: number): { text: string; title: string };
  onAdvance(time: number): void;
  onSeek(time: number): void;
  onRestart(): void;
  onInput?(): void;
}

export interface TransportClock {
  time: number;
  materialSeconds: number;
  playing: boolean;
  isPausedByHand: boolean;
  speed: number;
  loops: boolean;
}

export interface Transport {
  buttons: HTMLElement[];
  timeline: HTMLElement[];
  getTime(): number;
  getMaterialSeconds(): number;
  isPlaying(): boolean;
  setPlaying(playing: boolean): void;
  playUnlessPaused(): void;
  togglePlaying(): void;
  advance(seconds: number): void;
  step(): void;
  restart(): void;
  refresh(): void;
  getClock(): TransportClock;
  setClock(clock: TransportClock): void;
}

const createButton = (text: string, title: string) => {
  const button = element('button', text);

  button.title = title;
  button.setAttribute('aria-label', title);
  return button;
};

export const createTransport = (
  hooks: TransportHooks,
  settings: SettingsSection<Pick<ViewerSettings, 'speed' | 'loop'>>,
): Transport => {
  const play = createButton('❚❚', l10n.t('Pause (Space)'));
  const stop = createButton('■', l10n.t('Stop: back to the start, paused'));
  const restartButton = createButton('↺', l10n.t('Restart (R)'));
  const stepButton = createButton('⇥', l10n.t('Step one frame (.)'));
  const loop = createButton('⟳', l10n.t('Loop: start over at the end'));
  const slider = element('input');
  const time = element('span', '', 'viewer-time');
  const speedSelect = element('select');
  const clock = {
    time: 0,
    materialSeconds: 0,
    playing: true,
    speed: settings.values.speed,
    loops: settings.values.loop,
  };
  let isPausedByHand = false;

  play.id = 'viewerPlay';
  loop.id = 'viewerLoop';
  loop.setAttribute('aria-pressed', String(clock.loops));
  slider.type = 'range';
  slider.min = '0';
  slider.step = 'any';
  slider.title = l10n.t('Time');
  speedSelect.title = l10n.t('Playback speed');
  speedSelect.append(...SPEEDS.map((speed) => new Option(`${speed}×`, String(speed))));
  speedSelect.value = String(clock.speed);

  const isPlaying = () => clock.playing && hooks.canPlay();

  const refresh = () => {
    const length = hooks.getLength();
    const canPlay = hooks.canPlay();
    const playing = isPlaying();
    const label = playing ? l10n.t('Pause (Space)') : l10n.t('Play (Space)');
    const described = hooks.describeTime(clock.time);

    play.textContent = playing ? '❚❚' : '▶';
    play.title = label;
    play.setAttribute('aria-label', label);
    for (const each of [play, stop, restartButton, stepButton, loop, speedSelect]) {
      each.hidden = !canPlay;
    }
    slider.hidden = time.hidden = !canPlay && !length;
    slider.disabled = !length;
    slider.max = String(Math.max(length, clock.time));
    slider.value = String(clock.time);
    if (time.textContent !== described.text) {
      time.textContent = described.text;
    }
    time.title = described.title;
  };

  const setPlaying = (playing: boolean) => {
    clock.playing = playing;
    isPausedByHand = !playing;
    refresh();
  };

  const playUnlessPaused = () => {
    if (!isPausedByHand) {
      setPlaying(true);
    }
  };

  const restart = () => {
    clock.time = 0;
    hooks.onRestart();
    refresh();
  };

  const togglePlaying = () => {
    const length = hooks.getLength();

    if (!clock.playing && length && clock.time >= length && !hooks.isBusy()) {
      restart();
    }
    setPlaying(!clock.playing);
  };

  const advance = (seconds: number) => {
    const elapsed = seconds * clock.speed;
    const move = advancePlayhead(
      clock.time,
      elapsed,
      hooks.getLength(),
      hooks.isBusy(),
      clock.loops,
    );

    clock.materialSeconds += elapsed;
    clock.time = move.time;
    if (move.hasWrapped) {
      hooks.onRestart();
    } else {
      hooks.onAdvance(clock.time);
    }
    if (move.hasEnded) {
      clock.playing = false;
    }
    refresh();
  };

  const byHand = (run: () => void) => () => {
    run();
    hooks.onInput?.();
  };

  play.onclick = byHand(togglePlaying);
  stop.onclick = byHand(() => {
    clock.playing = false;
    isPausedByHand = true;
    restart();
  });
  restartButton.onclick = byHand(restart);
  stepButton.onclick = byHand(() => {
    clock.playing = false;
    isPausedByHand = true;
    clock.time += STEP_SECONDS;
    clock.materialSeconds += STEP_SECONDS;
    hooks.onAdvance(clock.time);
    refresh();
  });
  loop.onclick = byHand(() => {
    clock.loops = !clock.loops;
    loop.setAttribute('aria-pressed', String(clock.loops));
    settings.set('loop', clock.loops);
  });
  speedSelect.onchange = byHand(() => {
    clock.speed = Number(speedSelect.value);
    settings.set('speed', clock.speed);
  });
  slider.oninput = byHand(() => {
    const at = Number(slider.value);

    clock.playing = false;
    isPausedByHand = true;
    clock.materialSeconds += at - clock.time;
    clock.time = at;
    hooks.onSeek(at);
    refresh();
  });

  return {
    buttons: [play, stop, restartButton, stepButton, loop],
    timeline: [slider, time, speedSelect],
    getTime: () => clock.time,
    getMaterialSeconds: () => clock.materialSeconds,
    isPlaying,
    setPlaying,
    playUnlessPaused,
    togglePlaying,
    advance,
    step: () => {
      if (hooks.canPlay()) {
        stepButton.click();
      }
    },
    restart,
    refresh,
    getClock: () => ({ ...clock, isPausedByHand }),
    setClock: (next) => {
      clock.time = next.time;
      clock.materialSeconds = next.materialSeconds;
      clock.playing = next.playing;
      clock.speed = next.speed;
      clock.loops = next.loops;
      isPausedByHand = next.isPausedByHand;
      loop.setAttribute('aria-pressed', String(clock.loops));
      speedSelect.value = String(clock.speed);
      hooks.onSeek(clock.time);
      refresh();
    },
  };
};
