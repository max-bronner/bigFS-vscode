import { RETAIL_LANGUAGES } from '../install/retailArchives';

export const AUTO_LANGUAGE = 'auto';

const toLanguage = (name: string): string => name.replace(/patch\d+$/, '');

export const getArchiveLanguage = (archivePath: string): string | undefined => {
  const match = /(?:^|[\\/])lang[\\/]([^\\/]+)\.big$/i.exec(archivePath);
  const name = match?.[1].toLowerCase();

  return name && !name.endsWith('audio') ? toLanguage(name) : undefined;
};

export const listInstalledLanguages = (
  archivePaths: Iterable<string>,
  setting = AUTO_LANGUAGE,
): string[] => {
  const named = toLanguage(setting.trim().toLowerCase());
  const found = new Set<string>();

  for (const path of archivePaths) {
    const language = getArchiveLanguage(path);

    if (language && (RETAIL_LANGUAGES.includes(language) || language === named)) {
      found.add(language);
    }
  }
  return [...found];
};

export interface LanguageChoice {
  language?: string;
  ask: boolean;
}

export const chooseLanguage = (
  setting: string,
  installed: readonly string[],
  remembered?: string,
): LanguageChoice => {
  const wanted = toLanguage(setting.trim().toLowerCase());
  const answered = remembered && toLanguage(remembered);

  if (wanted && wanted !== AUTO_LANGUAGE) {
    return { language: wanted, ask: false };
  }
  if (installed.length === 1) {
    return { language: installed[0], ask: false };
  }
  if (answered && installed.includes(answered)) {
    return { language: answered, ask: false };
  }
  return { ask: installed.length > 1 };
};
