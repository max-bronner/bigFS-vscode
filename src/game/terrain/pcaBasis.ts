import { l10n } from '../../core/l10n';

export interface PcaBasis {
  frames: number;
  speed: number;
  rows: Float32Array[];
}

export const MAX_BASIS_FRAMES = 4096;
const BASIS_ROWS = 13;
const LOGIC_FRAMES_PER_SECOND = 30;
const COMPONENT_BLOCKS = [0, 2, 1];
export const PCA_BASIS_VECTORS = 7;

export const parsePcaBasis = (text: string): PcaBasis | string => {
  let frames = 0;
  let speed = 1;
  const named = new Map<string, number[]>();

  for (const line of text.split(/\r?\n/)) {
    const colon = line.indexOf(':');

    if (colon < 0) {
      continue;
    }

    const key = line.slice(0, colon).trim().toLowerCase();
    const rest = line.slice(colon + 1).trim();

    if (key === 'numframes') {
      frames = Number(rest);
      if (!Number.isInteger(frames) || frames < 1 || frames > MAX_BASIS_FRAMES) {
        return l10n.t('NumFrames {0} is not a count from 1 to {1}', rest, MAX_BASIS_FRAMES);
      }
    } else if (key === 'speed') {
      speed = Number(rest);
      if (!Number.isFinite(speed)) {
        return l10n.t('Speed {0} is not a number', rest);
      }
    } else if (key === 'mean' || /^basis\d+$/.test(key)) {
      const values = rest ? rest.split(/\s+/).map(Number) : [];

      if (values.some((value) => !Number.isFinite(value))) {
        return l10n.t('{0} holds something that is not a number', key);
      }
      named.set(key, values);
    }
  }
  if (!frames) {
    return l10n.t('no NumFrames');
  }

  const rows: Float32Array[] = [];

  for (const name of ['mean', ...Array.from({ length: BASIS_ROWS - 1 }, (_, k) => `basis${k}`)]) {
    const values = named.get(name);

    if (!values) {
      return l10n.t('no {0}', name);
    }
    if (values.length < frames * 3) {
      return l10n.t('{0} has {1} numbers where {2} frames need {3}', name, values.length, frames, frames * 3);
    }
    rows.push(Float32Array.from(values.slice(0, frames * 3)));
  }
  return { frames, speed, rows };
};

export const getPcaBasisFrame = (basis: PcaBasis, seconds: number): Float32Array => {
  const out = new Float32Array(PCA_BASIS_VECTORS * 4);
  const rate = LOGIC_FRAMES_PER_SECOND * basis.speed;
  const raw = Number.isFinite(seconds * rate) ? (seconds * rate) % basis.frames : 0;
  const position = raw < 0 ? raw + basis.frames : raw;
  const f0 = Math.min(Math.floor(position), basis.frames - 1);
  const f1 = (f0 + 1) % basis.frames;
  const t = position - f0;
  const component = (row: number, axis: number) => {
    const values = basis.rows[row];
    const block = COMPONENT_BLOCKS[axis] * basis.frames;
    const a = values[block + f0];

    return (a + (values[block + f1] - a) * t) / 255;
  };

  for (let axis = 0; axis < 3; axis++) {
    out[axis] = component(0, axis);
  }
  for (let group = 0; group < 2; group++) {
    for (let axis = 0; axis < 3; axis++) {
      for (let k = 0; k < 4; k++) {
        out[4 + (group * 3 + axis) * 4 + k] = component(1 + group * 4 + k, axis);
      }
    }
  }
  return out;
};
