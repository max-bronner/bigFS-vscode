import type { FindItem, FindKind } from './movieIndex';

const KIND_ORDER: FindKind[] = ['instance', 'component', 'label', 'text', 'script'];

export const findMatches = (items: FindItem[], query: string, limit = 60): FindItem[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const whole = words.join(' ');
  const rank = ({ title, kind }: FindItem): number => {
    const name = title.toLowerCase();
    const closeness = name === whole ? 0 : name.startsWith(whole) ? 1 : name.includes(whole) ? 2 : 3;

    return closeness * 10 + KIND_ORDER.indexOf(kind);
  };

  return items
    .filter((each) => words.every((word) => each.search.includes(word)))
    .map((each) => ({ each, score: rank(each) }))
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map(({ each }) => each);
};
