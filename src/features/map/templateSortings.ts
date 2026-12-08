const MAX_LINEAGE = 8;

export const MAX_SORTED_TEMPLATES = 20000;

export const readEditorSorting = (lines: readonly string[]): string | undefined => {
  for (const line of lines) {
    const found = /^\s*EditorSorting\s*=\s*([A-Za-z_][\w]*)/i.exec(line);

    if (found) {
      return found[1].toUpperCase();
    }
  }
  return undefined;
};

export const readParent = (header: string | undefined): string | undefined =>
  /^\s*(?:ChildObject|ObjectReskin)\s+\S+\s+(\S+)/i.exec(header ?? '')?.[1];

export const readTemplateSortings = async (
  names: readonly string[],
  readDefinition: (name: string) => Promise<readonly string[] | undefined>,
): Promise<Record<string, string>> => {
  const known = new Map<string, Promise<string | undefined>>();
  const sortings: Record<string, string> = {};

  const resolve = (name: string, chain: readonly string[]): Promise<string | undefined> => {
    const key = name.toLowerCase();
    let found = known.get(key);

    if (chain.includes(key) || chain.length > MAX_LINEAGE) {
      return Promise.resolve(undefined);
    }
    if (!found) {
      found = readDefinition(name)
        .catch(() => undefined)
        .then((lines) => {
          if (!lines) {
            return undefined;
          }

          const own = readEditorSorting(lines);
          const parent = readParent(lines[0]);

          return own ?? (parent ? resolve(parent, [...chain, key]) : undefined);
        });
      known.set(key, found);
    }
    return found;
  };

  for (const name of names.slice(0, MAX_SORTED_TEMPLATES)) {
    const sorting = await resolve(name, []);

    if (sorting) {
      sortings[name] = sorting;
    }
  }
  return sortings;
};
