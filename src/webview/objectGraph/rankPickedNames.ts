const splitWords = (name: string): string[] =>
  (name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [name]).map((word) => word.toLowerCase());

export const rankPickedNames = (
  names: readonly string[],
  current: string,
  objectName: string,
): string[] => {
  const currentWords = splitWords(current);
  const factions = new Set([currentWords[0], splitWords(objectName)[0]].filter(Boolean));
  const kind = currentWords.length > 1 ? currentWords[currentWords.length - 1] : undefined;
  const score = (name: string) => {
    if (name.toLowerCase() === current.toLowerCase()) {
      return 4;
    }

    const words = splitWords(name);
    const isFaction = factions.has(words[0]);
    const isKind = kind !== undefined && words.includes(kind);

    return (isFaction ? 2 : 0) + (isKind ? 1 : 0);
  };
  const scores = new Map(names.map((name) => [name, score(name)]));

  return [...names].sort((a, b) => scores.get(b)! - scores.get(a)! || a.localeCompare(b));
};
