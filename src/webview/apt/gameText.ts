import {
  resolveAptText,
  stripTextStyle,
  getTextKey,
} from '../../formats/apt/aptText';

let texts: Record<string, string> | undefined;

export const setGameText = (resolved: Record<string, string> | undefined) => {
  texts = resolved && { ...texts, ...resolved };
};

export const localise = (text: string): string => {
  if (!texts) {
    return text;
  }

  const key = getTextKey(text);

  return key
    ? (texts[key.toLowerCase()] ?? resolveAptText(text, () => undefined))
    : stripTextStyle(text);
};

export const isTextMissing = (key: string): boolean | undefined => {
  const found = texts?.[key.toLowerCase()];

  return found === undefined ? undefined : found === resolveAptText(key, () => undefined);
};

export const mergeGameText = (more: Record<string, string> | undefined) => {
  if (more) {
    texts = { ...texts, ...more };
  }
};
