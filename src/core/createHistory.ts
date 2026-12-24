export const createHistory = <T>(first: T) => {
  let current = first;
  let past: T[] = [];
  let future: T[] = [];
  let last: { group: string; at: number } | undefined;

  return {
    get current() {
      return current;
    },
    change(next: T, group?: string, at = Date.now()) {
      if (!group || last?.group !== group || at - last.at > 700) {
        past.push(current);
      }
      last = group ? { group, at } : undefined;
      future = [];
      current = next;
    },
    rewrite(map: (value: T) => T, next: T) {
      past = past.map(map);
      future = future.map(map);
      current = next;
      last = undefined;
    },
    undo(): boolean {
      if (!past.length) {
        return false;
      }
      future.push(current);
      current = past.pop()!;
      last = undefined;
      return true;
    },
    redo(): boolean {
      if (!future.length) {
        return false;
      }
      past.push(current);
      current = future.pop()!;
      last = undefined;
      return true;
    },
    reset(value: T) {
      current = value;
      past = [];
      future = [];
      last = undefined;
    },
  };
};
