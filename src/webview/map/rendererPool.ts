export interface PooledRenderer<R, S, P> {
  renderer: R;
  scene: S;
  pose?: P;
}

export const createRendererPool = <R extends { dispose(): void }, S, P>(create: (scene: S) => R) => {
  const held = new Map<string, PooledRenderer<R, S, P>>();
  const users = new Map<number, Set<string>>();
  let isSweepDue = false;

  return {
    take(user: number, key: string, scene: S): PooledRenderer<R, S, P> {
      let entry = held.get(key);

      if (!entry || entry.scene !== scene) {
        entry?.renderer.dispose();
        entry = { renderer: create(scene), scene };
        held.set(key, entry);
      }

      let keys = users.get(user);

      if (!keys) {
        keys = new Set();
        users.set(user, keys);
      }
      keys.add(key);
      return entry;
    },
    release(user: number): void {
      if (users.delete(user)) {
        isSweepDue = true;
      }
    },
    sweep(): void {
      if (!isSweepDue) {
        return;
      }
      isSweepDue = false;

      const used = new Set<string>();

      users.forEach((keys) => keys.forEach((key) => used.add(key)));
      for (const [key, entry] of held) {
        if (!used.has(key)) {
          entry.renderer.dispose();
          held.delete(key);
        }
      }
    },
    get size(): number {
      return held.size;
    },
    dispose(): void {
      held.forEach(({ renderer }) => renderer.dispose());
      held.clear();
      users.clear();
    },
  };
};
