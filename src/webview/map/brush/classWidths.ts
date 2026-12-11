import type { MapTextureClass } from '../../../formats/map/mapBlendTiles';
import { describeTextureBudgetRefusal } from '../../../formats/map/mapTextureClasses';
import type { TextureClassWidthMessage } from '../protocol';
import { countTextureTiles } from '../texturePicker';

export type ClassWidthAnswer = { width: number } | { refusal: string };

export interface ClassWidths {
  request(names: readonly string[]): void;
  claim(names: readonly string[]): string[];
  get(name: string): ClassWidthAnswer | undefined;
  whenAnswered(names: readonly string[]): Promise<void>;
  receive(message: TextureClassWidthMessage): void;
  forget(name: string): void;
}

export const createClassWidths = (post: (names: string[]) => void): ClassWidths => {
  const answers = new Map<string, ClassWidthAnswer>();
  const asked = new Set<string>();
  const waiters: { names: string[]; resolve(): void }[] = [];

  const isAnswered = (name: string) => answers.has(name.toLowerCase());
  const settle = () => {
    for (let at = waiters.length - 1; at >= 0; at--) {
      if (waiters[at].names.every(isAnswered)) {
        waiters.splice(at, 1)[0].resolve();
      }
    }
  };

  const widths: ClassWidths = {
    request(names) {
      const asking = widths.claim(names);

      if (asking.length) {
        post(asking);
      }
    },
    claim(names) {
      const asking = [...new Map(names.map((name) => [name.toLowerCase(), name])).values()].filter((name) => {
        const key = name.toLowerCase();
        const answer = answers.get(key);

        return !asked.has(key) && (!answer || 'refusal' in answer);
      });

      asking.forEach((name) => {
        answers.delete(name.toLowerCase());
        asked.add(name.toLowerCase());
      });
      return asking;
    },
    get: (name) => answers.get(name.toLowerCase()),
    whenAnswered(names) {
      widths.request(names.filter((name) => !isAnswered(name)));
      return names.every(isAnswered) ? Promise.resolve() : new Promise((resolve) => waiters.push({ names: [...names], resolve }));
    },
    receive(message) {
      const key = String(message.name).toLowerCase();

      asked.delete(key);
      answers.set(
        key,
        typeof message.width === 'number' && Number.isInteger(message.width) && message.width > 0
          ? { width: message.width }
          : { refusal: message.refusal ?? String(message.name) },
      );
      settle();
    },
    forget(name) {
      answers.delete(name.toLowerCase());
    },
  };

  return widths;
};

export interface ClassAddPlan {
  added: MapTextureClass[];
  refusal?: { name: string; reason: string };
}

export const planClassAdds = (classes: readonly MapTextureClass[], names: readonly string[], widths: Pick<ClassWidths, 'get'>): ClassAddPlan => {
  const added: MapTextureClass[] = [];
  let tileCount = countTextureTiles(classes);

  for (const name of names) {
    const answer = widths.get(name);

    if (!answer) {
      continue;
    }

    if ('refusal' in answer) {
      return { added, refusal: { name, reason: answer.refusal } };
    }

    const { width } = answer;
    const reason = describeTextureBudgetRefusal(classes.length + added.length, tileCount, width);

    if (reason) {
      return { added, refusal: { name, reason } };
    }
    added.push({ firstTile: tileCount, tileCount: width * width, width, name });
    tileCount += width * width;
  }
  return { added };
};
