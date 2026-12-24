import type { TestEffect } from './testEffects';
import type { TestTeam, TestUnit, TestWorld } from './testWorld';

export interface TestContext {
  readonly world: TestWorld;
  findTeam(raw: string, isAdding?: boolean): TestTeam | undefined;
  findUnit(raw: string): TestUnit | undefined;
  findPlayer(raw: string): string;
  hasExisted(unit: string): boolean;
  hasCrossed(side: 'entered' | 'exited', area: string, unit: TestUnit): boolean;
  readFlag(name: string): boolean;
  setFlag(name: string, value: boolean): void;
  readCounter(name: string): number;
  setCounter(name: string, value: number): void;
  readTimer(name: string): { value: number; isCounting: boolean } | undefined;
  setTimer(name: string, frames: number): void;
  pauseTimer(name: string, isPaused: boolean): void;
  enable(name: string, isOn: boolean): boolean;
  call(name: string): string | undefined;
  noteCreated(team: TestTeam): void;
  kill(unit: TestUnit): void;
  remove(units: readonly TestUnit[]): void;
  show(effect: TestEffect): void;
  framesSincePlayed(name: string): number | undefined;
  pick(count: number): number;
}
