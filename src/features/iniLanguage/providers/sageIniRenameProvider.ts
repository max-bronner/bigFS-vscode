import { Position, Range, WorkspaceEdit, l10n, window } from 'vscode';
import type { RenameProvider, TextDocument, Uri } from 'vscode';
import type { SageIniDocuments } from '../../../services/ini/sageIniDocuments';
import type { SageIniIndex } from '../../../services/ini/sageIniIndex';
import { resolveSageSymbol } from '../../../formats/ini/sageIniSymbol';

const NAME_PATTERN = /^[^\s=;"]+$/;

const findSymbol = async (
  documents: SageIniDocuments,
  document: TextDocument,
  position: Position,
) => {
  const [parsed, schema] = await Promise.all([
    documents.parse(document),
    documents.getSchema(),
  ]);
  const defined = parsed.macros.find(
    ({ line, start, end }) =>
      line === position.line &&
      position.character >= start &&
      position.character <= end,
  );

  if (defined) {
    return {
      name: defined.name,
      namespaces: [] as readonly string[],
      range: new Range(defined.line, defined.start, defined.line, defined.end),
    };
  }

  const symbol = resolveSageSymbol(
    parsed,
    schema,
    position.line,
    position.character,
  );

  return (
    symbol && {
      name: symbol.name,
      namespaces: symbol.namespaces,
      range: new Range(
        symbol.line,
        symbol.token.start,
        symbol.line,
        symbol.token.end,
      ),
    }
  );
};

interface RenamePlace {
  uri: Uri;
  line: number;
  start: number;
  end: number;
}

export type RenamePlan =
  | { places: RenamePlace[]; skipped: Uri[] }
  | { refusal: string };

export const planSageIniRename = (
  index: Pick<SageIniIndex, 'findMacro' | 'findMacroUses' | 'findDefinitions' | 'findReferences' | 'describeOrigin'>,
  symbol: { name: string; namespaces: readonly string[] },
  from: Uri,
  isReadOnly: (uri: Uri) => boolean,
): RenamePlan => {
  const refuse = (definition: RenamePlace): RenamePlan => ({
    refusal: l10n.t(
      '{0} is defined in {1}, which bigFS keeps read-only, so it is not renamed. Copy the definition into your mod first.',
      symbol.name,
      index.describeOrigin(definition.uri),
    ),
  });
  const found: RenamePlace[] = [];
  const macro = index.findMacro(symbol.name, from);

  if (macro) {
    if (isReadOnly(macro.uri)) {
      return refuse(macro);
    }
    found.push(macro, ...index.findMacroUses(symbol.name, from));
  } else {
    const winners: RenamePlace[] = [];

    for (const namespace of symbol.namespaces) {
      const definitions = index.findDefinitions(namespace, symbol.name, from);

      if (definitions.length) {
        winners.push(definitions[0]);
      }
      found.push(...definitions, ...index.findReferences(namespace, symbol.name, from));
    }

    if (winners.length && winners.every((winner) => isReadOnly(winner.uri))) {
      return refuse(winners[0]);
    }
  }

  const places = new Map(found.map((place) => [`${place.uri.toString()}#${place.line}:${place.start}`, place]));
  const kept = [...places.values()];
  const skipped = new Map(
    kept.filter((place) => isReadOnly(place.uri)).map((place) => [place.uri.toString(), place.uri]),
  );

  return { places: kept.filter((place) => !skipped.has(place.uri.toString())), skipped: [...skipped.values()] };
};

export const createSageIniRenameProvider = (
  documents: SageIniDocuments,
  index: SageIniIndex,
  isReadOnly: (uri: Uri) => boolean,
): RenameProvider => ({
  async prepareRename(document, position) {
    const symbol = await findSymbol(documents, document, position);

    if (
      !symbol ||
      (!symbol.namespaces.length && !index.findMacro(symbol.name, document.uri))
    ) {
      throw new Error(
        l10n.t('Only a definition, a reference or a macro can be renamed'),
      );
    }

    return { range: symbol.range, placeholder: symbol.name };
  },

  async provideRenameEdits(document, position, newName) {
    if (!NAME_PATTERN.test(newName)) {
      throw new Error(l10n.t('\'{0}\' cannot be a name: it would split the line', newName));
    }

    const symbol = await findSymbol(documents, document, position);

    if (!symbol) {
      return undefined;
    }

    await index.whenReady();
    await index.syncOpenDocuments();

    const plan = planSageIniRename(index, symbol, document.uri, isReadOnly);

    if ('refusal' in plan) {
      throw new Error(plan.refusal);
    }

    const edit = new WorkspaceEdit();

    for (const place of plan.places) {
      edit.replace(place.uri, new Range(place.line, place.start, place.line, place.end), newName);
    }

    if (plan.skipped.length) {
      void window.showWarningMessage(
        l10n.t(
          '{0} keeps its old name in files bigFS keeps read-only: {1}',
          symbol.name,
          plan.skipped.map((uri) => index.describeOrigin(uri)).join(', '),
        ),
      );
    }

    return edit;
  },
});
