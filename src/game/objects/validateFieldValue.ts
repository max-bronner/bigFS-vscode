import { COLOR_CHANNEL_MAX } from '../../formats/ini/sageIniColors';
import { l10n } from '../../core/l10n';
import { readCoordText } from './fieldValueText';
import type { FieldInput } from './objectBlocks';

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)$/;
const INTEGER = /^[-+]?\d+$/;
const CHANNEL_TAG = /^([RGBA]):(.*)$/i;
const LISTED_WORDS = 5;

const sayOneOf = (values: readonly string[]) =>
  values.length > LISTED_WORDS ? l10n.t('{0} and {1} more', values.slice(0, LISTED_WORDS).join(', '), values.length - LISTED_WORDS) : values.join(', ');

const checkColor = (text: string): string | undefined => {
  const tokens = text.split(/\s+/).filter(Boolean);
  const seen = new Set<string>();

  for (let at = 0; at < tokens.length; at++) {
    const tag = CHANNEL_TAG.exec(tokens[at]);

    if (!tag) {
      if (seen.size >= 3 && tokens.slice(at).every((token) => NUMBER.test(token))) {
        break;
      }
      return l10n.t('Write the colour as R:255 G:128 B:0, with A:255 for opacity');
    }

    const key = tag[1].toUpperCase();
    const number = tag[2] || tokens[++at] || '';

    if (seen.has(key)) {
      return l10n.t('Channel {0} is written twice', key);
    }
    seen.add(key);
    if (!NUMBER.test(number)) {
      return l10n.t('Channel {0} needs a number', key);
    }
    if (Number(number) < 0 || Number(number) > COLOR_CHANNEL_MAX) {
      return l10n.t('Channel {0} is {1}, but the game reads 0 to {2}', key, number, COLOR_CHANNEL_MAX);
    }
  }
  return ['R', 'G', 'B'].every((key) => seen.has(key)) ? undefined : l10n.t('A colour needs R, G and B');
};

export const validateFieldValue = (input: FieldInput, text: string): string | undefined => {
  const value = text.trim();

  if (input.kind === 'text') {
    return undefined;
  }
  if (!value) {
    return l10n.t('A value is needed: remove the field to leave it out');
  }
  switch (input.kind) {
    case 'bool':
      return /^(yes|no)$/i.test(value) ? undefined : l10n.t('Write Yes or No');
    case 'number':
      if (input.isInteger ? !INTEGER.test(value) : !NUMBER.test(value)) {
        return input.isInteger ? l10n.t('Write a whole number, as 12') : l10n.t('Write a number, as 12.5');
      }
      return undefined;
    case 'percent':
      return NUMBER.test(value.replace(/%$/, '')) ? undefined : l10n.t('Write a percentage, as 50%');
    case 'enum':
      return input.values.some((each) => each.toLowerCase() === value.toLowerCase()) ? undefined : l10n.t('Not one of {0}', sayOneOf(input.values));
    case 'flags': {
      const unknown = value.split(/\s+/).find((word) => !input.values.some((each) => each.toLowerCase() === word.toLowerCase()));

      return unknown === undefined ? undefined : l10n.t("'{0}' is not one of {1}", unknown, sayOneOf(input.values));
    }
    case 'color':
      return checkColor(value);
    case 'coord':
      return readCoordText(value) ? undefined : l10n.t('Write the position as X:0 Y:0 Z:5');
    case 'reference':
      return /\s/.test(value) ? l10n.t('A name is one word, without spaces') : undefined;
  }
};
