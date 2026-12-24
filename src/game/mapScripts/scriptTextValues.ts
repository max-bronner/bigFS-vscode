import type { MapScriptParameter } from '../../formats/map/mapFile';
import { getParameterSpec } from './scriptParameters';
import type { ScriptLiteral } from './scriptTextSyntax';

const WORDS: Readonly<Record<number, { first: number; words: string[] }>> = {
  6: { first: 0, words: ['<', '<=', '==', '>=', '>', '!='] },
  8: { first: 0, words: ['false', 'true'] },
  20: { first: -3, words: ['peaceful', 'sleeping', 'passive', 'normal', 'alert', 'aggressive'] },
  37: { first: 0, words: ['none', 'ground', 'air', 'any'] },
  57: { first: 0, words: ['+', '-', '*', '/'] },
};

const RELATIONS = ['enemy', 'neutral', 'friend'];
const RELATION = 19;

const AVAILABILITY = 50;

export const listValueWords = (type: number): string[] => {
  const { input } = getParameterSpec(type);

  if (type === RELATION) {
    return RELATIONS;
  }
  if (input.control === 'pair') {
    return input.pairs().map((pair) => pair.text);
  }
  return WORDS[type]?.words ?? [];
};

const make = (type: number, fields: Partial<MapScriptParameter> = {}): MapScriptParameter => ({ type, int: 0, real: 0, text: '', ...fields });

const formatFloat = (value: number): string => {
  if (!Number.isFinite(value)) {
    return String(value);
  }
  for (let digits = 1; digits < 10; digits++) {
    const short = Number(value.toPrecision(digits));

    if (Math.fround(short) === Math.fround(value)) {
      return String(short);
    }
  }
  return String(value);
};

const toDegrees = (radians: number): string => {
  for (let digits = 3; digits < 12; digits++) {
    const degrees = Number(((radians * 180) / Math.PI).toPrecision(digits));

    if (Math.fround((degrees * Math.PI) / 180) === Math.fround(radians)) {
      return String(degrees);
    }
  }
  return String((radians * 180) / Math.PI);
};

export const quoteText = (text: string): string =>
  `"${text.replace(/[\\"\n\r\t]/g, (char) => `\\${char === '\n' ? 'n' : char === '\r' ? 'r' : char === '\t' ? 't' : char}`)}"`;

export const readLiteralValue = (literal: ScriptLiteral, type: number): MapScriptParameter | undefined => {
  if (literal.kind === 'record') {
    return readRecord(literal.value);
  }

  const { input } = getParameterSpec(type);

  if (type === AVAILABILITY) {
    return literal.kind === 'string' ? make(type, { text: literal.value }) : undefined;
  }
  if (type === RELATION) {
    const at = literal.kind === 'word' ? RELATIONS.indexOf(literal.value) : -1;

    return at < 0 ? undefined : make(type, { int: at, text: RELATIONS[at][0].toUpperCase() + RELATIONS[at].slice(1) });
  }
  if (WORDS[type]) {
    const { first, words } = WORDS[type];
    const at = literal.kind === 'word' ? words.indexOf(literal.value) : -1;

    return at < 0 ? undefined : make(type, { int: at + first });
  }
  switch (input.control) {
    case 'integer':
      return literal.kind === 'number' && Number.isInteger(literal.value) && Math.abs(literal.value) <= 0x7fffffff ? make(type, { int: literal.value }) : undefined;
    case 'real':
      return literal.kind === 'number' ? make(type, { real: Math.fround(literal.value) }) : undefined;
    case 'angle':
      return literal.kind === 'number' ? make(type, { real: Math.fround((literal.value * Math.PI) / 180) }) : undefined;
    case 'position':
      return literal.kind === 'tuple' && literal.value.length === 3
        ? make(type, { position: literal.value.map(Math.fround) as [number, number, number] })
        : undefined;
    case 'pair': {
      const pair = literal.kind === 'word' ? input.pairs().find((item) => item.text === literal.value) : undefined;

      return pair && make(type, { int: pair.int, text: pair.text });
    }
    default:
      return literal.kind === 'string' ? make(type, { text: literal.value }) : undefined;
  }
};

const readRecord = (fields: Record<string, ScriptLiteral>): MapScriptParameter | undefined => {
  const { type, int, real, text, position } = fields;
  const isNumber = (field: ScriptLiteral | undefined): boolean => !field || field.kind === 'number';

  if (type?.kind !== 'number' || !isNumber(int) || !isNumber(real) || (text && text.kind !== 'string')) {
    return undefined;
  }
  if (position && !(position.kind === 'tuple' && position.value.length === 3)) {
    return undefined;
  }
  return make(type.value, {
    int: int?.kind === 'number' ? int.value : 0,
    real: real?.kind === 'number' ? Math.fround(real.value) : 0,
    text: text?.kind === 'string' ? text.value : '',
    ...(position?.kind === 'tuple' ? { position: position.value.map(Math.fround) as [number, number, number] } : {}),
  });
};

const isSameValue = (a: MapScriptParameter, b: MapScriptParameter): boolean =>
  a.type === b.type &&
  a.int === b.int &&
  Object.is(Math.fround(a.real), Math.fround(b.real)) &&
  a.text === b.text &&
  (a.position === undefined) === (b.position === undefined) &&
  (a.position ?? []).every((part, at) => Object.is(Math.fround(part), Math.fround(b.position![at])));

const formatPosition = (position: readonly number[]): string => `(${position.map(formatFloat).join(', ')})`;

const formatPlain = (value: MapScriptParameter): string | undefined => {
  const { type, int, real, text, position } = value;
  const { input } = getParameterSpec(type);

  if (type === AVAILABILITY) {
    return quoteText(text);
  }
  if (type === RELATION) {
    return RELATIONS[int];
  }
  if (WORDS[type]) {
    return WORDS[type].words[int - WORDS[type].first];
  }
  switch (input.control) {
    case 'integer':
      return String(int);
    case 'real':
      return formatFloat(real);
    case 'angle':
      return toDegrees(real);
    case 'position':
      return position && formatPosition(position);
    case 'pair':
      return input.pairs().some((pair) => pair.text === text) ? text : undefined;
    default:
      return quoteText(text);
  }
};

const readBack = (written: string, type: number): MapScriptParameter | undefined => {
  const span = { line: 0, start: 0, endLine: 0, end: 0 };
  const literal: ScriptLiteral = written.startsWith('"')
    ? { ...span, kind: 'string', value: '' }
    : written.startsWith('(')
      ? { ...span, kind: 'tuple', value: written.slice(1, -1).split(', ').map(Number) }
      : /^-?(\d|\.|Infinity|NaN)/.test(written)
        ? { ...span, kind: 'number', value: Number(written) }
        : { ...span, kind: 'word', value: written };

  return readLiteralValue(literal, type);
};

export const formatValue = (value: MapScriptParameter, type: number | undefined): string => {
  const plain = value.type === type ? formatPlain(value) : undefined;

  if (plain !== undefined) {
    const back = plain.startsWith('"') ? make(value.type, { text: value.text }) : readBack(plain, value.type);

    if (back && isSameValue(back, value)) {
      return plain;
    }
  }

  const fields = [
    `type: ${value.type}`,
    value.int ? `int: ${value.int}` : '',
    value.real ? `real: ${formatFloat(value.real)}` : '',
    value.text ? `text: ${quoteText(value.text)}` : '',
    value.position ? `position: ${formatPosition(value.position)}` : '',
  ];

  return `{ ${fields.filter(Boolean).join(', ')} }`;
};
