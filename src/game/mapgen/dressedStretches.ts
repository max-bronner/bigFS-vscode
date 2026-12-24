import type { WorldPoint } from './layoutAnchors';
import { getValueNoise } from './noise';

const STRETCH_WAVE = 420;

const DRESSED_FROM = 0.6;

export const isDressedStretch = ([x, y]: WorldPoint, seed: number): boolean => getValueNoise(x, y, STRETCH_WAVE, seed ^ 0x57e7) >= DRESSED_FROM;
