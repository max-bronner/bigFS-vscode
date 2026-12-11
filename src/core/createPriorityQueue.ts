export interface PriorityQueue {
  run<T>(key: string, task: () => Promise<T>): Promise<T>;
  prioritise(keys: readonly string[]): void;
}

export interface PriorityQueueOptions {
  concurrency: number;
  reserved?: number;
  burst: number;
}

interface QueuedTask {
  key: string;
  start(): void;
}

export const createPriorityQueue = ({ concurrency, reserved = 0, burst }: PriorityQueueOptions): PriorityQueue => {
  const waiting: QueuedTask[] = [];
  let ranks = new Map<string, number>();
  let running = 0;
  let streak = 0;

  const takeNext = (isReservedSlot: boolean): QueuedTask | undefined => {
    let best = -1;
    let oldest = -1;

    waiting.forEach((task, at) => {
      const rank = ranks.get(task.key);

      if (rank === undefined) {
        oldest = oldest < 0 ? at : oldest;
      } else if (best < 0 || rank < ranks.get(waiting[best].key)!) {
        best = at;
      }
    });

    const isUnranked = !isReservedSlot && (best < 0 || (oldest >= 0 && streak >= burst));
    const at = isUnranked ? oldest : best;

    if (at < 0) {
      return undefined;
    }
    streak = isUnranked ? 0 : oldest >= 0 ? streak + 1 : 0;
    return waiting.splice(at, 1)[0];
  };

  const pump = () => {
    const shared = Math.max(1, concurrency);

    while (running < shared + Math.max(0, reserved)) {
      const next = takeNext(running >= shared);

      if (!next) {
        return;
      }
      running++;
      next.start();
    }
  };

  return {
    run<T>(key: string, task: () => Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        waiting.push({
          key,
          start() {
            void Promise.resolve()
              .then(task)
              .then(resolve, reject)
              .finally(() => {
                running--;
                pump();
              });
          },
        });
        pump();
      });
    },
    prioritise(keys) {
      ranks = new Map();
      keys.forEach((key) => !ranks.has(key) && ranks.set(key, ranks.size));
      pump();
    },
  };
};
