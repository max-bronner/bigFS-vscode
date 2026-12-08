import type * as vscode from 'vscode';
import type { SageBlock } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { findNamedGraphRootBlock, isPowerRoot } from '../../game/objects/graphRoots';
import { readOverviewFacts } from '../../game/objects/objectFacts';
import type { OverviewFacts } from '../../game/objects/objectFacts';
import { buildObjectGraph } from '../../game/objects/objectGraph';
import type { BuiltObjectGraph, GraphPlace } from '../../game/objects/objectGraph';
import type { EntryLocator } from '../entryLocator';
import { createDefinitionFinder } from './definitionLookups';
import { findGraphUsers } from './graphUsers';
import type { SageIniIndex } from './sageIniIndex';
import type { ParseCache, ParsedFile } from './workspaceText';

export interface ObjectGraphLookups {
  index: Pick<SageIniIndex, 'findDefinitions' | 'findReferences' | 'findMacro' | 'findMacroUses' | 'findString' | 'getNames'>;
  parses: Pick<ParseCache, 'get' | 'getFile'>;
  locator: Pick<EntryLocator, 'findUri'>;
  describePlace(uri: vscode.Uri, line: number): GraphPlace;
}

export interface ObjectGraphRequest {
  schema: SageIniSchema;
  uri: vscode.Uri;
  name: string;
  line: number;
  file?: ParsedFile;
  from: vscode.Uri;
  expanded?: readonly string[];
  sections?: Readonly<Record<string, boolean>>;
  pinned?: readonly string[];
}

export interface ObjectGraphReading {
  built: BuiltObjectGraph;
  block: SageBlock;
  readFacts(): Promise<OverviewFacts>;
}

export const readObjectGraph = async (lookups: ObjectGraphLookups, request: ObjectGraphRequest): Promise<ObjectGraphReading | undefined> => {
  const { index, parses, locator, describePlace } = lookups;
  const { uri, name, from } = request;
  const file = request.file ?? (await parses.getFile(uri));
  const block = file && findNamedGraphRootBlock(file.parsed, name, request.line);

  if (!file || !block) {
    return undefined;
  }

  const macros = new Map(file.parsed.macros.map((macro) => [macro.name.toLowerCase(), macro.value]));
  const resolveMacro = (macro: string) => macros.get(macro.toLowerCase()) ?? index.findMacro(macro, from)?.value;
  const readFile = async (other: vscode.Uri) => (other.toString() === uri.toString() ? file : parses.getFile(other));
  const { users, more } = isPowerRoot(block.keyword)
    ? await findGraphUsers(index, { keyword: block.keyword, name }, from, readFile, describePlace)
    : { users: undefined, more: 0 };
  const built = (await buildObjectGraph({
    schema: request.schema,
    parsed: file.parsed,
    lines: file.lines,
    line: block.startLine,
    place: describePlace(uri, block.startLine),
    resolveMacro,
    expanded: new Set(request.expanded),
    sections: request.sections,
    users,
    moreUsers: more,
    pinned: request.pinned,
    resolveFile: async (named) => {
      for (const candidate of named.candidates) {
        const found = await locator.findUri(candidate, from);

        if (found) {
          return { ...describePlace(found, 0), isReadOnly: true };
        }
      }
      return undefined;
    },
    resolve: async (namespace, wanted) => {
      const [definition] = index.findDefinitions(namespace, wanted, from);
      const read = definition && (await readFile(definition.uri));

      return (
        read && {
          name: definition.name,
          keyword: definition.keyword,
          place: describePlace(definition.uri, definition.line),
          ...read,
        }
      );
    },
  }))!;

  return {
    built,
    block,
    readFacts: () =>
      readOverviewFacts(built.graph, {
        find: createDefinitionFinder(index, parses, from),
        findText: (label) => index.findString(label, from)?.text,
        findMacro: resolveMacro,
        listNames: (namespace) => index.getNames(namespace),
        describeMacro: (macro) => {
          const found = index.findMacro(macro, from);
          const place = found && describePlace(found.uri, found.line);

          return found && place && { uses: index.findMacroUses(macro).length, path: place.path, isReadOnly: place.isReadOnly };
        },
      }),
  };
};
