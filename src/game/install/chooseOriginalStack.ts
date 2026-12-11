import type { StackTraits } from './installLayers';

const isModLayer = ({ kind, base }: StackTraits): boolean => kind === 'mod' && !base;

export const chooseOriginalStack = <T extends StackTraits>(
  original: T | undefined,
  originalStack: readonly T[],
  changedStack: readonly T[],
): T[] => {
  if (original && isModLayer(original)) {
    return originalStack.slice(Math.max(0, originalStack.indexOf(original)));
  }

  const stack = !original || changedStack.includes(original) ? changedStack : originalStack;

  return stack.filter((layer) => !isModLayer(layer));
};
