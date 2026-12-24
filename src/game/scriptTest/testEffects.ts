export type TestOutcome = 'victory' | 'defeat';

export type TestEffect =
  | { kind: 'sound'; name: string }
  | { kind: 'message'; label: string }
  | { kind: 'objective'; objective: number; state: 'shown' | 'hidden' | 'done' }
  | { kind: 'camera'; x: number; y: number }
  | { kind: 'outcome'; outcome: TestOutcome };

export interface TestPresentation {
  objectives: Map<number, 'shown' | 'hidden' | 'done'>;
  outcome?: TestOutcome;
  camera?: { x: number; y: number };
}
