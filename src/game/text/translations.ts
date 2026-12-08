import { l10n } from '../../core/l10n';

const LANGUAGES = [
  'english',
  'german',
  'french',
  'spanish',
  'italian',
  'polish',
  'russian',
  'dutch',
  'swedish',
  'norwegian',
  'danish',
  'finnish',
  'czech',
  'hungarian',
  'portuguese',
  'brazilian',
  'chinese',
  'korean',
  'japanese',
  'arabic',
  'greek',
  'turkish',
];

const CSF_LANGUAGES = [
  'english',
  'english (uk)',
  'german',
  'french',
  'spanish',
  'italian',
  'japanese',
  'jabber',
  'korean',
  'chinese',
];

export const detectTableLanguage = (path: string, csfLanguage?: number): string => {
  const segments = path
    .toLowerCase()
    .split(/[\\/]/)
    .flatMap((segment) => [segment, segment.replace(/\.[^.]*$/, '')]);
  const named = LANGUAGES.find((language) =>
    segments.some(
      (segment) =>
        segment === language ||
        segment.startsWith(`${language}_`) ||
        segment.endsWith(`_${language}`),
    ),
  );

  if (named) {
    return named;
  }
  if (csfLanguage !== undefined) {
    return CSF_LANGUAGES[csfLanguage] ?? l10n.t('language {0}', csfLanguage);
  }
  return 'unknown';
};

export interface StringTable {
  path: string;
  language: string;
  labels: ReadonlyMap<string, { label: string; text: string }>;
}

export interface LanguageGap {
  language: string;
  tables: string[];
  missing: { label: string; text: string; from: string }[];
}

export const findTranslationGaps = (tables: StringTable[]): LanguageGap[] => {
  const languages = new Map<string, StringTable[]>();

  for (const table of tables) {
    languages.set(table.language, [
      ...(languages.get(table.language) ?? []),
      table,
    ]);
  }

  const has = (language: string, key: string) =>
    languages.get(language)!.some((table) => table.labels.has(key));
  const union = new Map<
    string,
    { label: string; text: string; from: string }
  >();

  for (const [language, own] of [...languages].sort(([a], [b]) =>
    a === 'english' ? -1 : b === 'english' ? 1 : a.localeCompare(b),
  )) {
    for (const table of own) {
      for (const [key, { label, text }] of table.labels) {
        if (!union.has(key)) {
          union.set(key, { label, text, from: language });
        }
      }
    }
  }

  return [...languages]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([language, own]) => ({
      language,
      tables: own.map((table) => table.path),
      missing: [...union]
        .filter(([key]) => !has(language, key))
        .map(([, entry]) => entry)
        .sort((a, b) => a.label.localeCompare(b.label)),
    }));
};

export interface UndefinedLabel {
  label: string;
  usedIn: string;
}

export const findUndefinedLabels = (
  used: ReadonlyMap<string, { label: string; usedIn: string }>,
  tables: readonly StringTable[],
): UndefinedLabel[] =>
  [...used]
    .filter(([key]) => !tables.some((table) => table.labels.has(key)))
    .map(([, entry]) => entry)
    .sort((a, b) => a.label.localeCompare(b.label));
