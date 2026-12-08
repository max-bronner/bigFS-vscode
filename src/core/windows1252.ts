import { l10n } from './l10n';

const HIGH_CONTROLS =
  '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f' +
  '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';

const UPPER_HALF = new Map(
  Array.from({ length: 128 }, (_, index) => [
    index < 32 ? HIGH_CONTROLS[index] : String.fromCharCode(index + 128),
    index + 128,
  ]),
);

const CHUNK = 0x8000;

export const fromCodeUnits = (units: ArrayLike<number>): string => {
  const chunks: string[] = [];

  for (let at = 0; at < units.length; at += CHUNK) {
    chunks.push(
      String.fromCharCode(...Array.prototype.slice.call(units, at, at + CHUNK)),
    );
  }
  return chunks.join('');
};

const isAscii = (bytes: Uint8Array): boolean => {
  for (let at = 0; at < bytes.length; at += 1) {
    if (bytes[at] > 0x7f) {
      return false;
    }
  }
  return true;
};

const asciiDecoder = new TextDecoder('utf-8');

export const decodeWindows1252 = (bytes: Uint8Array): string => {
  if (isAscii(bytes)) {
    return asciiDecoder.decode(bytes);
  }

  let text = '';

  for (let at = 0; at < bytes.length; at += CHUNK) {
    text += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  }
  return text.replace(
    /[\x80-\x9f]/g,
    (char) => HIGH_CONTROLS[char.charCodeAt(0) - 0x80],
  );
};

export const decodeIniText = (bytes: Uint8Array): string =>
  decodeWindows1252(
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes,
  );

export const encodeWindows1252 = (
  text: string,
  replacement?: number,
): Uint8Array =>
  Uint8Array.from(Array.from(text), (char) => {
    const code = char.charCodeAt(0);
    const byte = code < 128 ? code : UPPER_HALF.get(char);

    if (byte !== undefined) {
      return byte;
    }

    if (replacement === undefined) {
      throw new Error(
        l10n.t('{0} cannot be written in Windows-1252', JSON.stringify(char)),
      );
    }

    return replacement;
  });

export const encodeIniText = (text: string): Uint8Array =>
  Uint8Array.from(Array.from(text), (char) => {
    const code = char.charCodeAt(0);

    return code < 0x100 ? code : (UPPER_HALF.get(char) ?? 0x3f);
  });

const LATIN1_CONTROLS = /[\x80-\x9f]/g;

const HIGH_CHARACTERS = new RegExp(
  `[${Array.from(HIGH_CONTROLS).filter((char) => char.charCodeAt(0) > 0xff).join('')}]`,
  'g',
);

export const matchDocumentEncoding = (text: string, encoding: string): string =>
  encoding === 'iso88591'
    ? text.replace(HIGH_CHARACTERS, (char) => String.fromCharCode(UPPER_HALF.get(char)!))
    : encoding === 'windows1252'
      ? text.replace(LATIN1_CONTROLS, (char) => HIGH_CONTROLS[char.charCodeAt(0) - 0x80])
      : text;

export const findUnencodableCharacters = (text: string): string[] => [
  ...new Set(
    Array.from(text).filter(
      (char) => char.charCodeAt(0) >= 128 && !UPPER_HALF.has(char),
    ),
  ),
];
