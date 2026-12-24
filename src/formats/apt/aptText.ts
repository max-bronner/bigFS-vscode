const DROP_SHADOW = '&dropshadow';

export const stripTextStyle = (text: string): string =>
  text.toLowerCase().endsWith(DROP_SHADOW)
    ? text.slice(0, text.length - DROP_SHADOW.length)
    : text;

export const getTextKey = (text: string): string | undefined => {
  const plain = stripTextStyle(text);

  return plain.startsWith('$') && plain.length > 1 ? plain : undefined;
};

export const getTextLabel = (key: string): string => (key.includes(':') ? key.slice(1) : `APT:${key.slice(1)}`);

export const isTextKeyMissing = (key: string, find: (label: string) => string | undefined): boolean =>
  find(`APT:${key.slice(1)}`) === undefined && find(key.slice(1)) === undefined;

export const resolveAptText = (
  text: string,
  find: (label: string) => string | undefined,
): string => {
  const key = getTextKey(text);

  if (!key) {
    return stripTextStyle(text);
  }

  const name = key.slice(1);

  return find(`APT:${name}`) ?? find(name) ?? `MISSING: 'APT:${name}'`;
};

export const collectTextKeys = (strings: Iterable<unknown>): string[] => {
  const keys = new Set<string>();

  for (const value of strings) {
    const key = typeof value === 'string' ? getTextKey(value) : undefined;

    if (key) {
      keys.add(key);
    }
  }
  return [...keys];
};
