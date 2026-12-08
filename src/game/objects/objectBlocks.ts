import { UNCHECKED_CONTEXT } from '../../formats/ini/sageIniSchema';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { stripComment } from '../../formats/ini/sageIniParser';
import { l10n } from '../../core/l10n';
import { parseColorValue } from '../../formats/ini/sageIniColors';
import { getFieldLimits } from './fieldLimits';
import type { FieldLimits } from './fieldLimits';
import { readCoordText } from './fieldValueText';
import { evaluateMacroBody, formatValue } from '../../formats/ini/sageIniPreprocessor';
import type {
  SageBlock,
  SageDocument,
  SageStatement,
} from '../../formats/ini/sageIniParser';

export const OBJECT_KEYWORDS = ['object', 'childobject', 'objectreskin'];

export const MODULE_SLOTS = ['Draw', 'Body', 'Behavior'];

export type FieldInput =
  | { kind: 'text' }
  | { kind: 'bool' }
  | { kind: 'number'; isInteger: boolean; limits?: FieldLimits }
  | { kind: 'percent' }
  | { kind: 'color'; hasAlpha: boolean }
  | { kind: 'coord' }
  | { kind: 'enum'; values: string[] }
  | { kind: 'flags'; values: string[] }
  | { kind: 'reference'; namespaces: string[] };

export interface BlockField {
  line: number;
  keyword: string;
  value: string;
  input: FieldInput;
  resolved?: string;
}

export interface BlockInclude {
  line: number;
  path: string;
}

export interface BlockCard {
  line: number;
  endLine: number;
  keyword: string;
  moduleType?: string;
  moduleTag?: string;
  title: string;
  fields: BlockField[];
  includes: BlockInclude[];
  nestedCount: number;
  nestedLine?: number;
  addableFields: string[];
  context: string;
  isClosed: boolean;
}

const NUMBER_PATTERN = /^[-+]?(?:\d+\.?\d*|\.\d+)$/;
const INTEGER_PATTERN = /^[-+]?\d+$/;
const PERCENT_PATTERN = /^[-+]?(?:\d+\.?\d*|\.\d+)%$/;
const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const isCommentLine = (line: string): boolean =>
  line.trim() !== '' && stripComment(line).trim() === '';

export const findObjectBlock = (
  parsed: SageDocument,
  line: number,
): SageBlock | undefined =>
  parsed.blocks.find(
    (block) =>
      block.startLine === line &&
      OBJECT_KEYWORDS.includes(block.keyword.toLowerCase()),
  );

const FIELD_ORDER = new Intl.Collator(undefined, { numeric: true });

const fieldsByContext = new WeakMap<SageIniSchema, Map<string, readonly string[]>>();

const listContextFields = (schema: SageIniSchema, context: string): readonly string[] => {
  let byContext = fieldsByContext.get(schema);

  if (!byContext) {
    byContext = new Map();
    fieldsByContext.set(schema, byContext);
  }

  let fields = byContext.get(context);

  if (!fields) {
    fields =
      context === UNCHECKED_CONTEXT
        ? []
        : [
            ...new Set(
              schema
                .getContextKeywords(context)
                .filter((keyword) => keyword.kind === 'field')
                .map((keyword) => keyword.name),
            ),
          ].sort(FIELD_ORDER.compare);
    byContext.set(context, fields);
  }
  return fields;
};

const fieldsByBlock = new WeakMap<SageDocument, Map<SageBlock, SageStatement[]>>();

const indexFieldsByBlock = (parsed: SageDocument): Map<SageBlock, SageStatement[]> => {
  const owners: (SageBlock | undefined)[] = [];
  const claim = (block: SageBlock) => {
    for (let line = block.startLine + 1; line < block.endLine; line++) {
      owners[line] = block;
    }
    for (const child of block.children) {
      claim(child);
      owners[child.startLine] = undefined;
      owners[child.endLine] = undefined;
    }
  };

  parsed.blocks.forEach(claim);

  const index = new Map<SageBlock, SageStatement[]>();

  for (const statement of parsed.statements) {
    const owner = statement.kind === 'field' ? owners[statement.line] : undefined;

    if (owner) {
      const fields = index.get(owner);

      if (fields) {
        fields.push(statement);
      } else {
        index.set(owner, [statement]);
      }
    }
  }
  return index;
};

export const listDirectFields = (
  parsed: SageDocument,
  block: SageBlock,
): SageStatement[] => {
  let index = fieldsByBlock.get(parsed);

  if (!index) {
    index = indexFieldsByBlock(parsed);
    fieldsByBlock.set(parsed, index);
  }
  return [...(index.get(block) ?? [])];
};

const pickNumber = (keyword: string, type: string, value: string): FieldInput => {
  const isInteger = type === 'Int';

  if (!(isInteger ? INTEGER_PATTERN : NUMBER_PATTERN).test(value)) {
    return { kind: 'text' };
  }

  const limits = getFieldLimits(keyword, isInteger, type);

  return limits ? { kind: 'number', isInteger, limits } : { kind: 'number', isInteger };
};

const pickInput = (
  schema: SageIniSchema,
  statement: SageStatement,
  value: string,
): FieldInput => {
  const keyword = statement.keyword.text;
  const tokens = statement.values.map((token) => token.text);
  const type = schema.getEngineField(keyword)?.type;
  const values = schema.getEnumValues(keyword);
  const findValue = (token: string) =>
    values.find((each) => each.toLowerCase() === token.toLowerCase());

  const types = type?.split('|') ?? [];
  const color = types.includes('Color') ? parseColorValue(statement.values) : undefined;

  if (color && statement.values.every((token) => token.start < color.end || NUMBER_PATTERN.test(token.text))) {
    return { kind: 'color', hasAlpha: color.channels.some((channel) => channel.key === 'A') };
  }
  if (types.includes('Coord3D') && readCoordText(value)) {
    return { kind: 'coord' };
  }
  if (PERCENT_PATTERN.test(value) && types.some((each) => each === 'Real' || each === 'Int' || each === 'Percent')) {
    return { kind: 'percent' };
  }

  if (types.length > 1 && tokens.length === 1 && (types.includes('Real') || types.includes('Int')) && NUMBER_PATTERN.test(value)) {
    return pickNumber(keyword, types.includes('Real') ? 'Real' : 'Int', value);
  }

  switch (type) {
    case 'Bool':
      return /^(yes|no)$/i.test(value) ? { kind: 'bool' } : { kind: 'text' };
    case 'Real':
    case 'Int':
    case 'Percent':
      return pickNumber(keyword, type, value);
    case 'Enum':
      return values.length && tokens.length === 1 && findValue(tokens[0])
        ? { kind: 'enum', values: [...values] }
        : { kind: 'text' };
    case 'BitFlags':
      return values.length && tokens.every(findValue)
        ? { kind: 'flags', values: [...values] }
        : { kind: 'text' };
  }

  if (type !== undefined && type !== 'Ref' && type !== 'unknown') {
    return { kind: 'text' };
  }

  const namespaces = schema.getReferenceNamespaces(keyword, statement.context, 0);

  return namespaces.length && tokens.length <= 1
    ? { kind: 'reference', namespaces: [...namespaces] }
    : { kind: 'text' };
};

const MAX_MACRO_CHAIN = 8;

const evaluateNumber = (value: string, resolveMacro: (name: string) => string | undefined): string | undefined => {
  let text = value.trim();

  for (let depth = 0; depth <= MAX_MACRO_CHAIN; depth++) {
    if (text.startsWith('#')) {
      const result = evaluateMacroBody(text, resolveMacro);

      return result && 'value' in result ? formatValue(result.value) : undefined;
    }

    const body = NAME_PATTERN.test(text) ? resolveMacro(text)?.trim() : undefined;

    if (body === undefined) {
      return undefined;
    }
    if (/^[+-]?(\d+\.?\d*|\.\d+)%?$/.test(body)) {
      return body;
    }
    text = body;
  }
  return undefined;
};

const readField = (
  schema: SageIniSchema,
  lines: string[],
  statement: SageStatement,
  resolveMacro: (name: string) => string | undefined,
): BlockField => {
  const { values } = statement;
  const value = values.length
    ? lines[statement.line].slice(values[0].start, values[values.length - 1].end)
    : '';
  const macros = values.map((token) =>
    NAME_PATTERN.test(token.text) ? resolveMacro(token.text) : undefined,
  );
  const hasMacro = macros.some((each) => each !== undefined);
  const isLiteral = !hasMacro && !value.includes('#');

  return {
    line: statement.line,
    keyword: statement.keyword.text,
    value,
    input: isLiteral ? pickInput(schema, statement, value) : { kind: 'text' },
    resolved:
      (isLiteral ? undefined : evaluateNumber(value, resolveMacro)) ??
      (hasMacro ? values.map((token, at) => (macros[at] === undefined ? token.text : (evaluateNumber(token.text, resolveMacro) ?? macros[at]))).join(' ') : undefined),
  };
};

export const readBlockCard = (
  schema: SageIniSchema,
  parsed: SageDocument,
  lines: string[],
  block: SageBlock,
  resolveMacro: (name: string) => string | undefined,
): BlockCard => {
  const isInChild = (line: number) =>
    block.children.some(
      (child) => child.startLine <= line && line <= child.endLine,
    );

  return {
    line: block.startLine,
    endLine: block.endLine,
    keyword: block.keyword,
    moduleType: block.moduleType,
    moduleTag: block.moduleTag,
    title: [block.keyword, block.moduleType, block.moduleTag]
      .filter(Boolean)
      .join(' · '),
    fields: listDirectFields(parsed, block).map((statement) =>
      readField(schema, lines, statement, resolveMacro),
    ),
    includes: parsed.includes
      .filter(
        (include) =>
          include.line > block.startLine &&
          include.line < block.endLine &&
          !isInChild(include.line),
      )
      .map(({ line, path }) => ({ line, path })),
    nestedCount: block.children.length,
    nestedLine: block.children[0]?.startLine,
    addableFields: [...listContextFields(schema, block.context)],
    context: block.context,
    isClosed: block.isClosed,
  };
};

export interface SchemaFieldDescription {
  name: string;
  description: string;
}

const LISTED_VALUES = 4;

export const describeSchemaFields = (
  schema: SageIniSchema,
  context: string,
): SchemaFieldDescription[] => {
  const describe = (name: string) => {
    const field = schema.getEngineField(name);
    const namespaces = schema.getReferenceNamespaces(name, context);
    const values = schema.getEnumValues(name);
    const shown = values.slice(0, LISTED_VALUES).join(', ');
    const listed = values.length
      ? values.length > LISTED_VALUES
        ? l10n.t('{0} and {1} more', shown, values.length - LISTED_VALUES)
        : shown
      : l10n.t('the words the engine knows');
    const phrases: Record<string, string> = {
      Bool: l10n.t('Yes or No'),
      Int: l10n.t('a whole number'),
      Real: l10n.t('a number'),
      Percent: l10n.t('a percentage'),
      Color: l10n.t('a colour'),
      NumPair: l10n.t('two numbers'),
      Coord3D: l10n.t('X, Y and Z'),
      AssetPath: l10n.t('a file name'),
      Ref: l10n.t('a name'),
      RefList: l10n.t('names'),
      Composite: l10n.t('several values'),
      Enum: l10n.t('one of {0}', listed),
      BitFlags: l10n.t('flags from {0}', listed),
    };
    const or = l10n.t(' or ');
    const takes = namespaces.length
      ? /^[aeiou]/i.test(namespaces[0])
        ? l10n.t('names an {0}', namespaces.join(or))
        : l10n.t('names a {0}', namespaces.join(or))
      : [...new Set((field?.type ?? '').split('|').flatMap((type) => (phrases[type] ? [phrases[type]] : [])))].join(or) ||
        '';
    const isIgnored = Boolean(field && !field.used);

    return {
      description: isIgnored ? (takes ? l10n.t('{0}; the engine does not read it', takes) : l10n.t('the engine does not read it')) : takes,
      isIgnored,
    };
  };
  const rank = ({ description, isIgnored }: { description: string; isIgnored: boolean }) => (!description ? 2 : isIgnored ? 1 : 0);

  return listContextFields(schema, context)
    .map((name) => ({ name, ...describe(name) }))
    .sort((a, b) => rank(a) - rank(b))
    .map(({ name, description }) => ({ name, description }));
};
