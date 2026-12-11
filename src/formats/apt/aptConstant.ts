export const TYPED_CONST_CODES = {
  property: 2,
  none: 3,
  boolean: 5,
  float: 6,
  integer: 7,
  lookup: 8,
} as const;

export type TypedConstType = keyof typeof TYPED_CONST_CODES;

export interface TypedConst {
  type: TypedConstType;
  word: number;
}

export type ConstValue = string | number | TypedConst;

const CANONICAL_NAN = 0x7fc00000;

const floatView = new DataView(new ArrayBuffer(4));

const wordToFloat = (word: number): number => {
  floatView.setUint32(0, word);
  return floatView.getFloat32(0);
};

const floatToWord = (value: number): number => {
  if (Number.isNaN(value)) {
    return CANONICAL_NAN;
  }
  floatView.setFloat32(0, value);
  return floatView.getUint32(0);
};

export const isTypedConstType = (name: string): name is TypedConstType =>
  Object.prototype.hasOwnProperty.call(TYPED_CONST_CODES, name);

export const findTypedConstType = (code: number): TypedConstType | undefined =>
  (Object.keys(TYPED_CONST_CODES) as TypedConstType[]).find(
    (type) => TYPED_CONST_CODES[type] === code,
  );

export const isTypedConst = (value: unknown): value is TypedConst =>
  typeof value === 'object' && value !== null && 'word' in value;

export const isSameConst = (a: ConstValue, b: ConstValue): boolean =>
  isTypedConst(a) && isTypedConst(b)
    ? a.type === b.type && a.word === b.word
    : a === b;

export const getTypedConstValue = ({
  type,
  word,
}: TypedConst): boolean | number | undefined => {
  switch (type) {
    case 'boolean':
      return word !== 0;
    case 'float':
      return wordToFloat(word);
    case 'integer':
      return word | 0;
    default:
      return undefined;
  }
};

export const formatTypedConst = ({ type, word }: TypedConst): string => {
  if (type === 'boolean') {
    return word === 0 ? 'false' : word === 1 ? 'true' : String(word);
  }
  if (type === 'integer') {
    return String(word | 0);
  }
  if (type !== 'float') {
    return String(word);
  }

  const value = wordToFloat(word);

  if (Number.isNaN(value)) {
    return word === CANONICAL_NAN
      ? 'nan'
      : `0x${word.toString(16).padStart(8, '0')}`;
  }
  if (!Number.isFinite(value)) {
    return value > 0 ? 'inf' : '-inf';
  }
  if (Object.is(value, -0)) {
    return '-0';
  }

  for (let digits = 1; digits < 9; digits++) {
    const short = Number(value.toPrecision(digits));

    if (Math.fround(short) === value) {
      return String(short);
    }
  }

  return String(Number(value.toPrecision(9)));
};

export const toTypedConst = (
  type: TypedConstType,
  value: number,
): TypedConst | undefined => {
  if (type === 'float') {
    return { type, word: floatToWord(value) };
  }

  const [min, max] =
    type === 'boolean'
      ? [0, 1]
      : type === 'integer'
        ? [-0x80000000, 0x7fffffff]
        : [0, 0xffffffff];

  return Number.isInteger(value) && value >= min && value <= max
    ? { type, word: value >>> 0 }
    : undefined;
};

export const parseTypedConst = (
  type: TypedConstType,
  text: string,
): TypedConst | undefined => {
  const isHex = /^0x[0-9a-f]{1,8}$/i.test(text);

  if (type === 'float') {
    if (isHex) {
      return { type, word: Number(text) };
    }

    const special = { nan: NaN, inf: Infinity, '-inf': -Infinity }[text];

    return special !== undefined ||
      /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text)
      ? toTypedConst(type, special ?? Number(text))
      : undefined;
  }
  if (type === 'boolean') {
    if (text === 'true' || text === 'false') {
      return { type, word: text === 'true' ? 1 : 0 };
    }
    return /^\d+$/.test(text) && Number(text) <= 0xffffffff
      ? { type, word: Number(text) }
      : undefined;
  }

  return isHex || /^-?\d+$/.test(text)
    ? toTypedConst(type, Number(text))
    : undefined;
};
