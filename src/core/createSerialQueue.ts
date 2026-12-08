export type SerialQueue = <T>(task: () => Promise<T>) => Promise<T>;

export const createSerialQueue = (): SerialQueue => {
  let last: Promise<unknown> = Promise.resolve();

  return (task) => {
    const run = last.then(task);

    last = run.catch(() => undefined);
    return run;
  };
};
