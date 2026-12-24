import type { Random } from '../noise';

export interface SceneFrame {
  random: Random;
  base: number;
  isFree(x: number, y: number): boolean;
  lay(template: string | undefined, x: number, y: number, angle: number, extra?: { z?: number }): boolean;
}

export const within = ([low, high]: readonly [number, number], share: number) => low + (high - low) * share;

const decks = new WeakMap<SceneFrame, Map<readonly unknown[], unknown[]>>();

export const drawOne = <T>(list: readonly T[], frame: SceneFrame): T | undefined => {
  const drawn = decks.get(frame) ?? new Map<readonly unknown[], unknown[]>();

  decks.set(frame, drawn);
  if (!drawn.get(list)?.length) {
    drawn.set(list, [...list]);
  }
  const left = drawn.get(list)!;

  return left.splice(Math.floor(frame.random.next() * left.length), 1)[0] as T | undefined;
};

export const drawOnce = <T>(list: readonly T[], frame: SceneFrame): T | undefined => (decks.get(frame)?.get(list)?.length === 0 ? undefined : drawOne(list, frame));

export const pickOne = <T>(list: readonly T[], random: Random): T | undefined => list[Math.floor(random.next() * list.length)];
