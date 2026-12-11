import type { ComparedSide } from './protocol';

export interface LinkedSide<State extends object> {
  getState(): State;
  setState(state: Partial<State>): void;
  getClip?(): string | undefined;
  showClip?(id: string | undefined): void;
}

export interface CompareLink<State extends object> {
  isLocked(): boolean;
  setLocked(isLocked: boolean): void;
  follow(from: ComparedSide, parts: readonly (keyof State)[]): void;
  pickClip(from: ComparedSide, id: string | undefined): void;
  align(): void;
}

export const getOtherSide = (side: ComparedSide): ComparedSide => (side === 'original' ? 'changed' : 'original');

export const createCompareLink = <State extends object>(
  sides: Readonly<Record<ComparedSide, LinkedSide<State>>>,
  onLockChange: (isLocked: boolean) => void = () => undefined,
): CompareLink<State> => {
  let isLocked = true;

  const align = () => {
    if (!isLocked) {
      return;
    }

    const { original, changed } = sides;

    changed.setState(original.getState());
    if (original.getClip && changed.showClip && changed.getClip?.() !== original.getClip()) {
      changed.showClip(original.getClip());
    }
  };

  return {
    isLocked: () => isLocked,
    setLocked: (next) => {
      if (next === isLocked) {
        return;
      }
      isLocked = next;
      align();
      onLockChange(isLocked);
    },
    follow: (from, parts) => {
      if (!isLocked || !parts.length) {
        return;
      }

      const state = sides[from].getState();

      sides[getOtherSide(from)].setState(
        Object.fromEntries(parts.map((part) => [part, state[part]])) as Partial<State>,
      );
    },
    pickClip: (from, id) => {
      if (isLocked) {
        sides[getOtherSide(from)].showClip?.(id);
      }
    },
    align,
  };
};
