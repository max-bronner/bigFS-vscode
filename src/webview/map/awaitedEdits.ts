export interface AwaitedEdits {
  add(onApplied: (error: string | undefined) => void): number;
  settle(id: number, error?: string): boolean;
}

export const createAwaitedEdits = (): AwaitedEdits => {
  const waiting = new Map<number, (error: string | undefined) => void>();
  let next = -1;

  return {
    add(onApplied) {
      const id = next--;

      waiting.set(id, onApplied);
      return id;
    },
    settle(id, error) {
      const onApplied = waiting.get(id);

      if (!onApplied) {
        return false;
      }
      waiting.delete(id);
      onApplied(error);
      return true;
    },
  };
};
