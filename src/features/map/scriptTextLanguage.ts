import * as vscode from 'vscode';
import { registerCommand } from '../../platform/commands';
import { getPartName, type CallEntry, type CallPart } from '../../game/mapScripts/callCatalogue';
import { listHookRenameEdits, listRenameEdits, renameWithin } from '../../game/mapScripts/editScripts';
import { formatScriptText } from '../../game/mapScripts/formatScriptText';
import { listChoices } from '../../game/mapScripts/listScriptChoices';
import { toCallKey } from '../../game/mapScripts/printScriptText';
import { findTextCall, findTextContext, findTextName, listTextNames, listVariableRenameEdits, walkTextNodes, type TextNameUse } from '../../game/mapScripts/readScriptTextNames';
import { getParameterSpec } from '../../game/mapScripts/scriptParameters';
import { findScriptNode, toPathKey } from '../../game/mapScripts/scriptNodes';
import { listValueWords } from '../../game/mapScripts/scriptTextValues';
import { parseScriptSyntax, type TextNode, type TextSpan } from '../../game/mapScripts/scriptTextSyntax';
import type { ScriptEntry } from '../../game/mapScripts/indexScripts';
import type { MapEdit } from '../../formats/map/mapEdit';
import { SCRIPT_LANGUAGE, describeContainer, getScriptTextUri, readScriptTextUri, readSideName, toContainerAddress, toScriptSource, type ScriptTextAnalysis, type ScriptTextView } from './scriptTextView';

const SELECTOR: vscode.DocumentSelector = { language: SCRIPT_LANGUAGE };

const SUGGEST_VALUE = 'bigfs.map.suggestScriptValue';

const toRange = (span: TextSpan): vscode.Range => new vscode.Range(span.line, span.start, span.endLine, span.end);

const describeSignature = (entry: CallEntry): { label: string; parameters: string[] } => {
  const parameters = (entry.types ?? []).map((type) => getParameterSpec(type).noun());

  return { label: `${entry.name}(${parameters.join(', ')})`, parameters };
};

const describeCallHelp = (entry: CallEntry): vscode.MarkdownString => {
  const text = new vscode.MarkdownString();

  text.appendCodeblock(describeSignature(entry).label, SCRIPT_LANGUAGE);
  text.appendText(`${entry.label}\n\n`);
  if (entry.title) {
    text.appendText(`${entry.title}\n\n`);
  }
  if (entry.help) {
    text.appendText(entry.help);
  }
  return text;
};

const toValueSnippet = (type: number, at: number): string => {
  const words = listValueWords(type);
  const escape = (word: string) => word.replace(/[\\$}|,]/g, '\\$&');
  const { input } = getParameterSpec(type);

  if (words.length) {
    return `\${${at}|${words.map(escape).join(',')}|}`;
  }
  if (input.control === 'name' || type === 50) {
    return `"\${${at}}"`;
  }
  return input.control === 'position' ? `(\${${at}:0}, 0, 0)` : `\${${at}:0}`;
};

const completeCalls = (analysis: ScriptTextAnalysis, part: CallPart, range: vscode.Range): vscode.CompletionItem[] =>
  analysis.catalogue
    .filter((entry) => entry.part === part)
    .map((entry) => {
      const item = new vscode.CompletionItem({ label: entry.name, description: entry.label }, part === 'condition' ? vscode.CompletionItemKind.Function : vscode.CompletionItemKind.Method);

      item.detail = getPartName(entry.part);
      item.documentation = describeCallHelp(entry);
      item.filterText = `${entry.name} ${entry.label}`;
      item.sortText = `${entry.types ? '0' : '1'}${entry.name}`;
      item.range = range;
      item.insertText = new vscode.SnippetString(`${entry.name}(${(entry.types ?? []).map((type, at) => toValueSnippet(type, at + 1)).join(', ')})`);
      item.command = { command: SUGGEST_VALUE, title: '' };
      return item;
    });

const completeStart = (inScript: boolean, part: 'condition' | 'action' | undefined, range: vscode.Range): vscode.CompletionItem[] => {
  const snippet = (label: string, body: string, detail: string, order: number) => {
    const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Snippet);

    item.insertText = new vscode.SnippetString(body);
    item.detail = detail;
    item.range = range;
    item.sortText = String(order);
    if (/ $/.test(body)) {
      item.command = { command: 'editor.action.triggerSuggest', title: '' };
    }
    return item;
  };
  const clauses = inScript
    ? [
        ...(part === undefined ? [snippet('when', 'when ', vscode.l10n.t('The first condition'), 0)] : []),
        ...(part === 'condition' ? [snippet('and', 'and ', vscode.l10n.t('A further condition'), 0), snippet('or', 'or ', vscode.l10n.t('A group of conditions that is enough on its own'), 1)] : []),
        snippet('then', 'then ', vscode.l10n.t('An action when the conditions are met'), 2),
        snippet('else', 'else ', vscode.l10n.t('An action when they are not'), 3),
      ]
    : [];

  return [
    ...clauses,
    snippet('script', 'script "${1:Name}" ${2:once}\n  when CONDITION_TRUE()\n  then $0', vscode.l10n.t('A new script'), 4),
    snippet('group', 'group "${1:Name}" {\n  $0\n}', vscode.l10n.t('A new group'), 5),
  ];
};

const completeValues = (view: ScriptTextView, analysis: ScriptTextAnalysis, context: { part: CallPart; call: string; index: number; isInString: boolean }, range: vscode.Range, choices: Parameters<typeof listChoices>[1]['ini']): vscode.CompletionItem[] => {
  const type = analysis.types.get(toCallKey(context.part, context.call))?.[context.index];

  if (type === undefined) {
    return [];
  }

  const words = listValueWords(type);

  if (words.length) {
    return words.map((word, at) => {
      const item = new vscode.CompletionItem(word, vscode.CompletionItemKind.EnumMember);

      item.range = range;
      item.sortText = String(at).padStart(3, '0');
      return item;
    });
  }

  const { input, noun } = getParameterSpec(type);
  const source = type === 50 ? undefined : input.control === 'name' ? input.source : undefined;
  const values =
    type === 50
      ? ['Available', 'Disabled', 'Hidden'].map((value) => ({ value, label: value }))
      : source
        ? listChoices(source, { map: toScriptSource(analysis.map.snapshot), index: view.index(analysis), ini: choices, type, side: analysis.container.side })
        : [];

  return values.map((choice) => {
    const item = new vscode.CompletionItem({ label: choice.value, description: noun() }, vscode.CompletionItemKind.Value);

    item.detail = [choice.label === choice.value ? '' : choice.label, 'detail' in choice ? choice.detail : ''].filter(Boolean).join(' · ');
    item.insertText = context.isInString ? choice.value.replace(/[\\"]/g, '\\$&') : `"${choice.value.replace(/[\\"]/g, '\\$&')}"`;
    item.filterText = item.insertText;
    item.range = range;
    return item;
  });
};

const findReplacedRange = (document: vscode.TextDocument, position: vscode.Position, isInString: boolean): vscode.Range => {
  const line = document.lineAt(position.line).text;

  if (!isInString) {
    return document.getWordRangeAtPosition(position, /#?[\w<>=!+*/-]+/) ?? new vscode.Range(position, position);
  }

  let start = position.character;

  while (start > 0 && !(line[start - 1] === '"' && line[start - 2] !== '\\')) {
    start--;
  }

  const rest = /^(?:\\.|[^"\\])*/.exec(line.slice(position.character))![0];

  return new vscode.Range(position.line, start, position.line, position.character + rest.length);
};

const KEYWORD_HELP: Record<string, () => string> = {
  script: () => vscode.l10n.t('A script: conditions checked while the map runs, and the actions they set off'),
  group: () => vscode.l10n.t('A folder of scripts, which switches them on and off together'),
  once: () => vscode.l10n.t('Turns itself off after its actions ran'),
  off: () => vscode.l10n.t('Does nothing until switched on; before a condition or action, leaves that line out'),
  subroutine: () => vscode.l10n.t('Runs only when another script calls it'),
  difficulty: () => vscode.l10n.t('The difficulties it runs at: all, none, easy, normal, hard'),
  every: () => vscode.l10n.t('Checks its conditions only this often, in seconds'),
  sequential: () => vscode.l10n.t('Runs its actions one after another, waiting for each'),
  loop: () => vscode.l10n.t('Starts the sequence again when it ends; a number says how often'),
  target: () => vscode.l10n.t('The team or unit the sequence is for'),
  when: () => vscode.l10n.t('The first condition'),
  and: () => vscode.l10n.t('A further condition'),
  or: () => vscode.l10n.t('A group of conditions that is enough on its own'),
  then: () => vscode.l10n.t('An action when the conditions are met'),
  else: () => vscode.l10n.t('An action when they are not'),
  not: () => vscode.l10n.t('Turns a condition round'),
};

const listReferences = async (view: ScriptTextView, document: vscode.TextDocument, analysis: ScriptTextAnalysis, name: TextNameUse): Promise<{ uri: vscode.Uri; use: TextNameUse }[]> => {
  const index = view.index(analysis);
  const { map: mapUri } = readScriptTextUri(document.uri);
  const paths = [
    ...(index.uses.get(name.key) ?? []).filter((use) => use.path.length).map((use) => use.path),
    ...(name.family === 'script' ? index.entries.filter((entry) => entry.node.name === name.text.split('/').pop()).map((entry) => entry.path) : []),
  ];
  const own = toPathKey(analysis.container.path);
  const documents = new Map<string, { uri: vscode.Uri; side: string }>();

  for (const path of paths) {
    const key = toPathKey(path);

    if (key.startsWith(`${own}/`)) {
      documents.set(document.uri.toString(), { uri: document.uri, side: analysis.container.side });
      continue;
    }

    const address = toContainerAddress(analysis.map.snapshot.scripts, path.slice(0, -1));
    const side = readSideName(analysis.map.snapshot, address.slot);
    const uri = getScriptTextUri(mapUri, address, describeContainer(side, address.groups.map(([group]) => group)).split(' / ').pop()!);

    documents.set(uri.toString(), { uri, side });
  }

  const found = await Promise.all(
    [...documents.values()].map(async ({ uri, side }) =>
      listTextNames(parseScriptSyntax(await view.readText(uri)), side, analysis.types)
        .filter((use) => use.key === name.key)
        .map((use) => ({ uri, use })),
    ),
  );

  return found.flat();
};

const findNamedScript = (view: ScriptTextView, analysis: ScriptTextAnalysis, text: string): ScriptEntry | undefined => {
  const index = view.index(analysis);
  const slash = text.indexOf('/');
  const side = slash < 0 ? analysis.container.side : text.slice(0, slash);
  const named = index.entries.filter((entry) => entry.node.name === text.slice(slash + 1));

  return named.find((entry) => entry.side === side) ?? (slash < 0 ? named[0] : undefined);
};

const listRenames = (view: ScriptTextView, analysis: ScriptTextAnalysis, name: TextNameUse, to: string): MapEdit[] => {
  const { map } = analysis;
  const lists = map.snapshot.scripts;
  const sides = map.snapshot.sides.map((_, slot) => readSideName(map.snapshot, slot));

  if (name.family !== 'script') {
    return listVariableRenameEdits(lists, sides, name.key, to);
  }

  const entry = findNamedScript(view, analysis, name.text);
  const node = entry && findScriptNode(lists, entry.path);

  if (!entry || !node) {
    throw new Error(vscode.l10n.t('There is no script or group "{0}" in the map; save the text first', name.text));
  }

  const slot = entry.path[0];
  const renamed = node.kind === 'script' ? { ...renameWithin(node, sides, slot, node.name, to), name: to } : { ...node, name: to, children: [] };

  return [
    { kind: 'scriptSet', path: entry.path, node: renamed },
    ...listRenameEdits(lists, sides, slot, node.name, to, toPathKey(entry.path)),
    ...listHookRenameEdits(map.snapshot.teams.map((team) => team.entries), sides[slot] ?? '', node.name, to),
  ];
};

const isRenamable = (name: TextNameUse): boolean => name.family === 'script' || name.family === 'flag' || name.family === 'counter';

const toSymbol = (document: vscode.TextDocument, node: TextNode): vscode.DocumentSymbol => {
  const last = Math.min(node.span.endLine, document.lineCount - 1);
  const symbol = new vscode.DocumentSymbol(
    node.name.value || '?',
    node.kind === 'script' ? [node.once ? 'once' : '', node.off ? 'off' : '', node.subroutine ? 'subroutine' : ''].filter(Boolean).join(' ') : '',
    node.kind === 'group' ? vscode.SymbolKind.Namespace : vscode.SymbolKind.Function,
    new vscode.Range(node.span.line, 0, last, document.lineAt(last).text.length),
    toRange(node.name),
  );

  if (node.kind === 'group') {
    symbol.children = node.children.map((child) => toSymbol(document, child));
  }
  return symbol;
};

export const registerScriptTextLanguage = (view: ScriptTextView): vscode.Disposable => {
  const read = async (document: vscode.TextDocument, position: vscode.Position) => {
    const analysis = await view.analyse(document.uri, document.getText());
    const names = listTextNames(analysis.syntax, analysis.container.side, analysis.types);

    return { analysis, name: findTextName(names, position.line, position.character) };
  };
  const choices = new Map<string, ReturnType<ScriptTextView['host']['readChoices']>>();

  return vscode.Disposable.from(
    registerCommand(SUGGEST_VALUE, async () => {
      await vscode.commands.executeCommand('editor.action.triggerParameterHints');
      await vscode.commands.executeCommand('editor.action.triggerSuggest');
    }),
    vscode.languages.registerCompletionItemProvider(
      SELECTOR,
      {
        async provideCompletionItems(document, position) {
          const lines = document.getText().split(/\r\n|\r|\n/);
          const context = findTextContext(lines, position.line, position.character);

          if (context.kind === 'other') {
            return [];
          }

          const range = findReplacedRange(document, position, context.kind === 'argument' && context.isInString);

          if (context.kind === 'start') {
            return completeStart(context.inScript, context.part, range);
          }

          const analysis = await view.analyse(document.uri, document.getText());

          await view.readInfo(analysis.map);
          if (context.kind === 'call') {
            return completeCalls(await view.analyse(document.uri, document.getText()), context.part, range);
          }

          const { map } = readScriptTextUri(document.uri);
          let found = choices.get(map.toString());

          if (!found) {
            found = view.host.readChoices(map, analysis.map.snapshot);
            choices.set(map.toString(), found);
          }
          return completeValues(view, analysis, context, range, await found);
        },
      },
      '(',
      ',',
      '"',
      ' ',
    ),
    vscode.languages.registerSignatureHelpProvider(
      SELECTOR,
      {
        async provideSignatureHelp(document, position) {
          const analysis = await view.analyse(document.uri, document.getText());
          const found = findTextCall(analysis.syntax, position.line, position.character);

          if (!found || found.onName) {
            return undefined;
          }

          const entry = analysis.catalogue.find((item) => item.part === found.part && item.name === found.call.name);

          if (!entry) {
            return undefined;
          }

          const { label, parameters } = describeSignature(entry);
          const signature = new vscode.SignatureInformation(label, entry.help || entry.label);
          let from = entry.name.length + 1;

          signature.parameters = parameters.map((parameter) => {
            const range: [number, number] = [from, from + parameter.length];

            from += parameter.length + 2;
            return new vscode.ParameterInformation(range);
          });

          const help = new vscode.SignatureHelp();

          help.signatures = [signature];
          help.activeParameter = found.argument;
          return help;
        },
      },
      '(',
      ',',
    ),
    vscode.languages.registerHoverProvider(SELECTOR, {
      async provideHover(document, position) {
        const { analysis, name } = await read(document, position);

        await view.readInfo(analysis.map);

        const full = await view.analyse(document.uri, document.getText());

        if (name) {
          const index = view.index(full);
          const count = (index.uses.get(name.key) ?? []).length;
          const kinds: Record<string, string> = {
            script: vscode.l10n.t('script'),
            flag: vscode.l10n.t('flag'),
            counter: vscode.l10n.t('counter or timer'),
            team: vscode.l10n.t('team'),
            unit: vscode.l10n.t('unit'),
            area: vscode.l10n.t('area'),
            waypoint: vscode.l10n.t('waypoint'),
            path: vscode.l10n.t('waypoint path'),
            player: vscode.l10n.t('player'),
          };

          return new vscode.Hover(new vscode.MarkdownString().appendText(`${kinds[name.family]} "${name.text}" · ${vscode.l10n.t('used {0} times', count)}`), toRange(name));
        }

        const found = findTextCall(full.syntax, position.line, position.character);

        if (found?.onName) {
          const entry = full.catalogue.find((item) => item.part === found.part && item.name === found.call.name);

          return entry && new vscode.Hover(describeCallHelp(entry), toRange(found.call.nameSpan));
        }

        const range = document.getWordRangeAtPosition(position, /[A-Za-z]+/);
        const word = range && document.getText(range);
        const help = word && /^\s*(?:script|group|when|and|or|then|else)?/.test(document.lineAt(position.line).text) ? KEYWORD_HELP[word] : undefined;

        if (help && !found) {
          return new vscode.Hover(new vscode.MarkdownString().appendText(help()), range);
        }

        const literal = found?.call.args[found.argument];
        const type = found && full.types.get(toCallKey(found.part, found.call.name))?.[found.argument];

        return literal && type !== undefined ? new vscode.Hover(new vscode.MarkdownString().appendText(getParameterSpec(type).noun()), toRange(literal)) : undefined;
      },
    }),
    vscode.languages.registerDefinitionProvider(SELECTOR, {
      async provideDefinition(document, position) {
        const { analysis, name } = await read(document, position);

        if (!name || !isRenamable(name)) {
          return undefined;
        }

        const found = await listReferences(view, document, analysis, name);
        const script = name.family === 'script' ? findNamedScript(view, analysis, name.text) : undefined;
        const definitions = found.filter(({ use }) => use.isDefinition && (!script || (use.node.kind === script.node.kind && use.node.name.value === script.node.name)));

        return definitions.map(({ uri, use }) => new vscode.Location(uri, toRange(use)));
      },
    }),
    vscode.languages.registerReferenceProvider(SELECTOR, {
      async provideReferences(document, position, context) {
        const { analysis, name } = await read(document, position);

        if (!name) {
          return undefined;
        }
        return (await listReferences(view, document, analysis, name))
          .filter(({ use }) => context.includeDeclaration || !(name.family === 'script' && use.isDefinition))
          .map(({ uri, use }) => new vscode.Location(uri, toRange(use)));
      },
    }),
    vscode.languages.registerRenameProvider(SELECTOR, {
      async prepareRename(document, position) {
        const { name } = await read(document, position);

        if (!name || !isRenamable(name)) {
          throw new Error(vscode.l10n.t('Scripts, groups, flags and counters can be renamed here. Rename teams, areas and waypoints on the map'));
        }

        const map = readScriptTextUri(document.uri).map.toString();

        if (vscode.workspace.textDocuments.some((other) => other.isDirty && other.uri.scheme === document.uri.scheme && readScriptTextUri(other.uri).map.toString() === map)) {
          throw new Error(vscode.l10n.t('Save the script texts of this map before renaming'));
        }

        const written = document.getText(toRange(name)).slice(1, -1);
        const from = name.start + 1 + written.lastIndexOf('/') + 1;

        return { range: new vscode.Range(name.line, from, name.line, name.end - 1), placeholder: name.text.slice(name.text.lastIndexOf('/') + 1) };
      },
      async provideRenameEdits(document, position, newName) {
        const { analysis, name } = await read(document, position);

        if (!name || !newName.trim() || /["/\\]/.test(newName)) {
          throw new Error(vscode.l10n.t('A name cannot be empty or hold quotes or slashes'));
        }

        const { map } = readScriptTextUri(document.uri);

        if (!view.host.find(map)) {
          await view.host.open(map);
        }

        const edits = listRenames(view, analysis, name, newName);

        view.host.commit(map, { kind: 'batch', edits, label: vscode.l10n.t('Rename in scripts') });
        return new vscode.WorkspaceEdit();
      },
    }),
    vscode.languages.registerDocumentSymbolProvider(SELECTOR, {
      provideDocumentSymbols: (document) => parseScriptSyntax(document.getText()).nodes.map((node) => toSymbol(document, node)),
    }),
    vscode.languages.registerFoldingRangeProvider(SELECTOR, {
      provideFoldingRanges(document) {
        const ranges: vscode.FoldingRange[] = [];

        walkTextNodes(parseScriptSyntax(document.getText()).nodes, (node) => {
          if (node.span.endLine > node.span.line) {
            ranges.push(new vscode.FoldingRange(node.span.line, node.kind === 'group' ? node.span.endLine - 1 : node.span.endLine, vscode.FoldingRangeKind.Region));
          }
        });
        return ranges;
      },
    }),
    vscode.languages.registerDocumentFormattingEditProvider(SELECTOR, {
      provideDocumentFormattingEdits(document) {
        const formatted = formatScriptText(document.getText());

        return formatted === document.getText() ? [] : [vscode.TextEdit.replace(new vscode.Range(0, 0, document.lineCount, 0), formatted)];
      },
    }),
  );
};
