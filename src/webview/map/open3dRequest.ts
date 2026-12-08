export type Open3dOutcome = 'build' | 'wait' | 'noHeights';

export interface Open3dRequest {
  ask(hasMap: boolean, hasHeights: boolean): Open3dOutcome;
  takeHeld(): boolean;
  drop(): void;
  readonly isHeld: boolean;
}

export const createOpen3dRequest = (): Open3dRequest => {
  let isHeld = false;

  return {
    ask(hasMap, hasHeights) {
      isHeld = !hasMap;
      return !hasMap ? 'wait' : hasHeights ? 'build' : 'noHeights';
    },
    takeHeld() {
      const wasHeld = isHeld;

      isHeld = false;
      return wasHeld;
    },
    drop() {
      isHeld = false;
    },
    get isHeld() {
      return isHeld;
    },
  };
};
