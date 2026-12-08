export const runNewest = <T>(
  read: () => Promise<T>,
  use: (value: T) => Promise<void> | void,
): (() => Promise<T>) => {
  let count = 0;
  let newest: Promise<T> | undefined;

  const run = async (ticket: number): Promise<T> => {
    let value: T;

    try {
      value = await read();
    } catch (error) {
      if (ticket !== count) {
        return newest!;
      }
      throw error;
    }
    if (ticket !== count) {
      return newest!;
    }
    await use(value);
    return value;
  };

  return () => {
    count += 1;
    newest = run(count);
    return newest;
  };
};
