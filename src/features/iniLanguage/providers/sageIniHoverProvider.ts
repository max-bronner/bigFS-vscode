import { Hover, MarkdownString, Range, l10n } from 'vscode';
import type { HoverProvider, Position, TextDocument, Uri } from 'vscode';
import type { SageIniDocuments } from '../../../services/ini/sageIniDocuments';
import type { SageIniSchema } from '../../../formats/ini/sageIniSchema';
import type {
  SageDocument,
  SageStatement,
  SageToken,
} from '../../../formats/ini/sageIniParser';
import {
  evaluateCall,
  evaluateMacroBody,
  formatValue,
} from '../../../formats/ini/sageIniPreprocessor';
import {
  findColorValue,
  formatColorSwatch,
} from '../../../formats/ini/sageIniColors';
import type { SageIniIndex } from '../../../services/ini/sageIniIndex';
import { getFileName } from '../../../core/paths';
import type { SageDefinition } from '../../../services/ini/sageIniTables';

const TYPE_NOTES: Record<string, string> = {
  AssetPath: l10n.t('a file path, loaded from another archive'),
  BitFlags: l10n.t('a space separated set of flags'),
  Bool: l10n.t('`Yes` or `No`'),
  Color: l10n.t('keyed channels, `R:255 G:255 B:255 A:255`'),
  Coord3D: l10n.t('keyed components, `X:0.0 Y:0.0 Z:0.0`'),
  Enum: l10n.t('one of a fixed set the engine closes'),
  Int: l10n.t('a whole number'),
  NumPair: l10n.t('a pair of numbers'),
  Percent: l10n.t('a percentage, written with a trailing `%`'),
  Real: l10n.t('a decimal number'),
  Ref: l10n.t('a name defined elsewhere'),
  String: l10n.t('a word or text'),
  RefList: l10n.t('names defined elsewhere'),
};

const findStatementAt = (
  { statements }: SageDocument,
  position: Position,
): SageStatement | undefined =>
  statements.find((statement) => statement.line === position.line);

const findTokenAt = (statement: SageStatement, character: number) =>
  [statement.keyword, ...statement.values].find(
    (token) => character >= token.start && character <= token.end,
  );

const describeKeyword = (
  statement: SageStatement,
  schema: SageIniSchema,
): MarkdownString => {
  const text = new MarkdownString();
  const name = statement.keyword.text;

  if (statement.block) {
    const engine = schema.isEngineBlock(name);

    text.appendMarkdown(`**${name}** — block`);
    text.appendMarkdown(
      engine
        ? l10n.t('\n\nDispatched by the engine at file scope.')
        : l10n.t('\n\nObserved in the shipped data. The engine does not dispatch on this name at file scope, so it is nested.'),
    );

    if (statement.block.moduleType) {
      text.appendMarkdown(
        l10n.t('\n\nModule slot. The type `{0}` decides which fields are legal below it', statement.block.moduleType) +
          (statement.block.moduleTag
            ? l10n.t(', and the tag `{0}` must be unique within its Object.', statement.block.moduleTag)
            : '.'),
      );
    }

    return text;
  }

  const engineField = schema.getEngineField(name);

  text.appendMarkdown(`**${name}** — field`);

  if (!engineField) {
    text.appendMarkdown(
      l10n.t('\n\nNot in the engine dump. That is not an error: the dump covers the tables it could recover, and the engine accepts more than the shipped data uses.'),
    );

    return text;
  }

  const note = TYPE_NOTES[engineField.type];
  const typeNote = note ? ` — ${note}` : '';

  if (engineField.source) {
    text.appendMarkdown(
      (engineField.source === 'custom'
        ? l10n.t('\n\nCustom field, read as `{0}`{1}.', engineField.type, typeNote)
        : l10n.t('\n\nAdded by {0}, read as `{1}`{2}.', engineField.source, engineField.type, typeNote)) +
        (engineField.description ? `\n\n${engineField.description}` : ''),
    );

    return text;
  }

  text.appendMarkdown(
    l10n.t('\n\nEngine defined, read as `{0}`{1}.', engineField.type, note ? ` — ${note}` : ''),
  );

  if (!engineField.used) {
    text.appendMarkdown(
      l10n.t('\n\n⚠️ No engine table still reads this field. It parses, but setting it has no effect.'),
    );
  }

  return text;
};

const describeValue = (
  statement: SageStatement,
  schema: SageIniSchema,
  value: string,
): MarkdownString | undefined => {
  const namespaces = schema.getReferenceNamespaces(
    statement.keyword.text,
    statement.context,
  );

  if (!namespaces.length) {
    return undefined;
  }

  const text = new MarkdownString();

  text.appendMarkdown(l10n.t('`{0}` — reference', value));
  text.appendMarkdown(
    namespaces.length === 1
      ? `\n\nResolves to a **${namespaces[0]}** definition.`
      : `\n\nResolves to a **${namespaces.join('** or **')}** definition, whichever holds the name.`,
  );

  return text;
};

export const createSageIniHoverProvider = (
  documents: SageIniDocuments,
  index: SageIniIndex,
  previewImage?: (definition: SageDefinition) => Promise<string | undefined>,
  previewCommandSet?: (definition: SageDefinition) => Promise<string>,
  describeSound?: (
    parsed: SageDocument,
    line: number,
    token: SageToken,
    uri: Uri,
  ) => Promise<MarkdownString | undefined>,
): HoverProvider => ({
  async provideHover(document: TextDocument, position: Position) {
    const [parsed, schema] = await Promise.all([
      documents.parse(document),
      documents.getSchema(),
    ]);
    const lookupMacro = (name: string) =>
      index.findMacro(name, document.uri)?.value;

    const call = parsed.calls.find(
      ({ line, start, end }) =>
        line === position.line &&
        position.character >= start &&
        position.character <= end,
    );

    if (call) {
      await index.whenReady();

      const result = evaluateCall(call, lookupMacro);
      const operands = call.operands
        .map((operand) => {
          const body = lookupMacro(operand.text);

          return body === undefined
            ? ''
            : `\n- \`${operand.text}\` = \`${body}\``;
        })
        .join('');
      const text = new MarkdownString();

      text.appendMarkdown(
        'value' in result
          ? `\`#${call.operation}\` = **${formatValue(result.value)}**${operands}`
          : l10n.t('`#{0}` cannot be evaluated: {1}', call.operation, result.error),
      );

      return new Hover(
        text,
        new Range(call.line, call.start, call.line, call.end),
      );
    }

    const statement = findStatementAt(parsed, position);

    if (!statement) {
      return undefined;
    }

    const token = findTokenAt(statement, position.character);

    if (!token) {
      return undefined;
    }

    const range = new Range(
      statement.line,
      token.start,
      statement.line,
      token.end,
    );

    const color = findColorValue(statement, schema);

    if (token === statement.keyword) {
      const text = describeKeyword(statement, schema);

      if (color) {
        text.appendMarkdown(`\n\n${formatColorSwatch(color)}`);
      }

      return new Hover(text, range);
    }

    if (color && token.start >= color.start && token.end <= color.end) {
      return new Hover(
        new MarkdownString(formatColorSwatch(color)),
        new Range(statement.line, color.start, statement.line, color.end),
      );
    }

    if (token.text.includes('#(')) {
      await index.whenReady();

      const expanded = token.text.replace(
        /#\(([^)]*)\)/g,
        (whole, name: string) => lookupMacro(name)?.trim() ?? whole,
      );
      const text = new MarkdownString();

      text.appendMarkdown(l10n.t('`{0}` expands to `{1}`', token.text, expanded));

      return new Hover(text, range);
    }

    await index.whenReady();

    const macro = index.findMacro(token.text, document.uri);

    if (macro) {
      const text = new MarkdownString();

      text.appendMarkdown(l10n.t('`{0}` — macro', macro.name));
      text.appendCodeblock(`#define ${macro.name} ${macro.value}`, 'sage-ini');

      const evaluated = evaluateMacroBody(macro.value, lookupMacro);

      if (evaluated) {
        text.appendMarkdown(
          'value' in evaluated
            ? `= **${formatValue(evaluated.value)}**`
            : l10n.t('Cannot be evaluated: {0}', evaluated.error),
        );
      }

      return new Hover(text, range);
    }

    const string = index.findString(token.text, document.uri);

    if (string) {
      const text = new MarkdownString();

      text.appendMarkdown(l10n.t('`{0}` — game text\n\n', string.label));
      text.appendText(string.text);

      return new Hover(text, range);
    }

    const [commandSet] = previewCommandSet
      ? index.findDefinitions('CommandSet', token.text, document.uri)
      : [];

    if (commandSet && previewCommandSet) {
      const text = new MarkdownString(await previewCommandSet(commandSet));

      text.supportHtml = true;
      return new Hover(text, range);
    }

    const contents = describeValue(statement, schema, token.text);
    const definitions = contents
      ? schema
          .getReferenceNamespaces(statement.keyword.text, statement.context)
          .flatMap((namespace) => index.findDefinitions(namespace, token.text, document.uri))
      : [];
    const [definition] = definitions;

    if (
      contents &&
      definition &&
      definitions.every((each) => index.isNeverLoaded(each.uri, document.uri))
    ) {
      contents.appendMarkdown(
        l10n.t('\n\nDefined only in `{0}`, a file the game never loads.', getFileName(definition.uri.path)),
      );
    }

    const sound = await describeSound?.(
      parsed,
      statement.line,
      token,
      document.uri,
    );

    if (sound) {
      return new Hover(contents ? [contents, sound] : sound, range);
    }
    const [image] = previewImage
      ? index.findDefinitions('MappedImage', token.text, document.uri)
      : [];
    const picture =
      image && previewImage ? await previewImage(image) : undefined;

    if (picture) {
      const text =
        contents ?? new MarkdownString(l10n.t('`{0}` — MappedImage', token.text));

      text.appendMarkdown(`\n\n${picture}`);

      return new Hover(text, range);
    }

    return contents ? new Hover(contents, range) : undefined;
  },
});
