import {
  decodeWindows1252,
  encodeWindows1252,
  findUnencodableCharacters,
  fromCodeUnits,
} from '../../core/windows1252';
import { l10n } from '../../core/l10n';

export interface CsfString {
  text: string;
  speech?: string;
}

export interface CsfLabel {
  name: string;
  strings: CsfString[];
}

export interface CsfFile {
  version: number;
  reserved: number;
  language: number;
  labels: CsfLabel[];
}

const HEADER_LENGTH = 24;

const tag = (bytes: Uint8Array, at: number) =>
  String.fromCharCode(...bytes.subarray(at, at + 4));

const encodeWindows1252Bytes = (text: string): number[] =>
  Array.from(encodeWindows1252(text));

export const describeCsfNameProblem = (name: string): string | undefined => {
  const missing = findUnencodableCharacters(name);

  return missing.length
    ? l10n.t('{0} cannot be stored in a .csf, which writes labels and speech names in Windows-1252', missing.map((char) => JSON.stringify(char)).join(' '))
    : undefined;
};

export const keepLineBreaks = (previous: string, typed: string): string =>
  previous.includes('\r\n') && !/(?<!\r)\n/.test(previous)
    ? typed.replace(/\r?\n/g, '\r\n')
    : typed;

export const parseCsf = (bytes: Uint8Array): CsfFile => {
  if (bytes.length < HEADER_LENGTH || tag(bytes, 0) !== ' FSC') {
    throw new Error(l10n.t('Not a CSF string table'));
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = HEADER_LENGTH;
  const need = (length: number, what: string) => {
    if (length > bytes.length - at) {
      throw new Error(l10n.t('The {0} at {1} runs past the end of the file', what, at));
    }
  };
  const u32 = (what: string) => {
    need(4, what);
    at += 4;

    return view.getUint32(at - 4, true);
  };
  const labels: CsfLabel[] = [];

  while (at < bytes.length) {
    need(4, l10n.t('label tag'));

    if (tag(bytes, at) !== ' LBL') {
      throw new Error(
        l10n.t('Expected a label at {0}, found {1}', at, JSON.stringify(tag(bytes, at))),
      );
    }

    at += 4;

    const count = u32(l10n.t('string count'));
    const nameLength = u32(l10n.t('label length'));

    need(nameLength, 'label');

    const name = decodeWindows1252(bytes.subarray(at, at + nameLength));
    const strings: CsfString[] = [];

    at += nameLength;

    for (let index = 0; index < count; index++) {
      need(4, l10n.t('string tag'));

      const kind = tag(bytes, at);

      if (kind !== ' RTS' && kind !== 'WRTS') {
        throw new Error(
          l10n.t('Expected a string at {0}, found {1}', at, JSON.stringify(kind)),
        );
      }

      at += 4;

      const length = u32(l10n.t('string length'));

      need(length * 2, 'string');

      const units = new Uint16Array(length);

      for (let unit = 0; unit < length; unit++) {
        units[unit] = ~view.getUint16(at + unit * 2, true) & 0xffff;
      }

      at += length * 2;

      const string: CsfString = { text: fromCodeUnits(units) };

      if (kind === 'WRTS') {
        const speechLength = u32(l10n.t('speech length'));

        need(speechLength, l10n.t('speech name'));
        string.speech = decodeWindows1252(
          bytes.subarray(at, at + speechLength),
        );
        at += speechLength;
      }

      strings.push(string);
    }

    labels.push({ name, strings });
  }

  return {
    version: view.getUint32(4, true),
    reserved: view.getUint32(16, true),
    language: view.getUint32(20, true),
    labels,
  };
};

export const writeCsf = (file: CsfFile): Uint8Array => {
  const out: number[] = [];
  const word = (value: number) =>
    out.push(
      value & 255,
      (value >>> 8) & 255,
      (value >>> 16) & 255,
      (value >>> 24) & 255,
    );
  const text = (value: string) =>
    out.push(...Array.from(value, (char) => char.charCodeAt(0)));

  text(' FSC');
  word(file.version);
  word(file.labels.length);
  word(file.labels.reduce((sum, label) => sum + label.strings.length, 0));
  word(file.reserved);
  word(file.language);

  for (const label of file.labels) {
    const name = encodeWindows1252Bytes(label.name);

    text(' LBL');
    word(label.strings.length);
    word(name.length);
    out.push(...name);

    for (const string of label.strings) {
      text(string.speech === undefined ? ' RTS' : 'WRTS');
      word(string.text.length);

      for (let index = 0; index < string.text.length; index++) {
        const unit = ~string.text.charCodeAt(index) & 0xffff;

        out.push(unit & 255, unit >>> 8);
      }

      if (string.speech !== undefined) {
        const speech = encodeWindows1252Bytes(string.speech);

        word(speech.length);
        out.push(...speech);
      }
    }
  }

  return Uint8Array.from(out);
};
