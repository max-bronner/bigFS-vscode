const MAX_NAMES = 10_000;
const NAME = /[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)?/g;
const MAX_NAME_LENGTH = 64;

export const listContextNames = (texts: readonly string[]): string[] => {
  const names = new Map<string, string>();

  for (const text of texts) {
    for (const line of text.split(/\r?\n/)) {
      const code = line.replace(/(;|\/\/).*$/, '');

      for (const [word] of code.matchAll(NAME)) {
        if (names.size >= MAX_NAMES) {
          return [...names.values()];
        }
        if (word.length <= MAX_NAME_LENGTH && !names.has(word.toLowerCase())) {
          names.set(word.toLowerCase(), word);
        }
      }
    }
  }
  return [...names.values()];
};
