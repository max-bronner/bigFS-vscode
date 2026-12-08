import { element } from '../shared/element';
import { fitWavePeaks, getWavePeaks } from './getWavePeaks';
import { listFileUses } from './listFileUses';
import type { AudioMessage, FileUse } from './protocol';
import { l10n } from '../../core/l10n';

const WAVE_HEIGHT = 64;

const PEAK_COLUMNS = 4096;

let releaseShown: (() => void) | undefined;

const addFact = (list: HTMLElement, term: string, value: string) => {
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');

  dt.textContent = term;
  dd.textContent = value;
  list.append(dt, dd);
};

const createWaveform = (
  audio: HTMLAudioElement,
  { wav, info }: AudioMessage,
): { canvas: HTMLCanvasElement; release: () => void } => {
  const canvas = element('canvas', undefined, 'wave');
  const scanned = getWavePeaks(wav, info.channels, PEAK_COLUMNS);
  let peaks: { width: number; values: Float32Array } | undefined;

  canvas.title = l10n.t('Click to move the playhead; the sound plays only from its own play button');

  const draw = () => {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(WAVE_HEIGHT * ratio);
    const context = canvas.getContext('2d');

    if (!context || !width) {
      return;
    }
    if (peaks?.width !== width) {
      peaks = { width, values: fitWavePeaks(scanned, width) };
    }
    canvas.width = width;
    canvas.height = height;

    const style = getComputedStyle(canvas);
    const accent = style.getPropertyValue('--vscode-focusBorder').trim() || '#0078d4';
    const played = info.durationSeconds
      ? Math.round((audio.currentTime / info.durationSeconds) * width)
      : 0;
    const middle = height / 2;
    const { values } = peaks;

    for (let x = 0; x < values.length / 2; x++) {
      const top = middle - values[x * 2 + 1] * middle;
      const bottom = middle - values[x * 2] * middle;

      context.fillStyle = x < played ? accent : style.color;
      context.globalAlpha = x < played ? 1 : 0.6;
      context.fillRect(x, top, 1, Math.max(1, bottom - top));
    }
    context.globalAlpha = 1;
    context.fillStyle = accent;
    context.fillRect(Math.min(played, width - ratio), 0, ratio, height);
  };

  let frame = 0;
  const follow = () => {
    draw();
    frame = audio.paused ? 0 : requestAnimationFrame(follow);
  };

  canvas.onpointerdown = (event) => {
    const box = canvas.getBoundingClientRect();

    if (box.width && Number.isFinite(audio.duration)) {
      audio.currentTime = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * audio.duration;
    }
  };
  audio.addEventListener('play', () => {
    if (!frame) {
      follow();
    }
  });
  audio.addEventListener('timeupdate', () => {
    if (!frame) {
      draw();
    }
  });

  const observer = new ResizeObserver(draw);

  observer.observe(canvas);
  return {
    canvas,
    release: () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    },
  };
};

export const showAudio = (
  main: HTMLElement,
  message: AudioMessage,
  reveal: (use: FileUse) => void,
): ((uses: readonly FileUse[]) => void) => {
  const { wav, info } = message;
  const list = document.createElement('dl');
  const audio = document.createElement('audio');
  const heading = element('h3', l10n.t('Used in'));
  const usedIn = element('div', l10n.t('Looking for the INI lines that play this sound…'), 'uses');

  addFact(list, l10n.t('Codec'), info.format);
  addFact(list, l10n.t('Channels'), String(info.channels));
  addFact(list, l10n.t('Sample rate'), `${info.sampleRate} Hz`);
  addFact(list, l10n.t('Bits per sample'), String(info.bitsPerSample));
  addFact(list, l10n.t('Duration'), `${info.durationSeconds.toFixed(2)} s`);
  audio.controls = true;
  releaseShown?.();

  const url = URL.createObjectURL(new Blob([wav as BlobPart], { type: 'audio/wav' }));
  const waveform = createWaveform(audio, message);

  audio.src = url;
  releaseShown = () => {
    waveform.release();
    URL.revokeObjectURL(url);
  };

  const uses = element('section', undefined, 'sound-uses');

  uses.append(heading, usedIn);
  main.replaceChildren(uses, list, waveform.canvas, audio);

  return (found) => {
    heading.textContent = found.length ? l10n.t('Used in ({0})', found.length) : l10n.t('Used in');
    usedIn.replaceChildren(...listFileUses(found, reveal));
  };
};
