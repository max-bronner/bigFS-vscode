import type * as vscode from 'vscode';
import { isFragmentPath, parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageBlock, SageDocument } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import type { IniDefinition } from '../../formats/particles/particleDefinitions';
import { readCatalogueEntries } from '../../game/fx/listCatalogueEffects';
import type { CatalogueEntry } from '../../game/fx/listCatalogueEffects';
import type { SageIniDocuments } from '../ini/sageIniDocuments';
import { readWorkspaceText } from '../ini/workspaceText';
import { listDefinitionHeaders, readDefinitionBlock } from './definitionHeaders';
import type { DefinitionHeader } from './definitionHeaders';
import { NEW_DEFINITIONS_URI } from './fxDraft';
import type { FxDraft } from './fxDraft';

export interface FxFile {
  lines: string[];
  base: string[];
  readonly text: string;
  findHeader(keyword: string, name: string): DefinitionHeader | undefined;
  findDefinition(keyword: string, name: string): IniDefinition | undefined;
  readDefinition(line: number): IniDefinition | undefined;
  parseAt(line: number): Promise<SageDocument>;
  catalogue(): readonly CatalogueEntry[];
}

export interface FxFiles {
  read(uri: vscode.Uri): Promise<FxFile>;
  expire(): void;
}

const NO_FILE = { text: '', lines: [] as string[] };

const moveBlock = (block: SageBlock, by: number): void => {
  block.startLine += by;
  block.endLine += by;
  block.children.forEach((child) => moveBlock(child, by));
};

const parseBlock = (lines: readonly string[], header: DefinitionHeader, schema: SageIniSchema): SageDocument | undefined => {
  const parsed = parseSageIni(lines.slice(header.startLine, header.endLine + 1), schema);
  const [block] = parsed.blocks;

  if (parsed.blocks.length !== 1 || !block.isClosed || block.endLine !== header.endLine - header.startLine) {
    return undefined;
  }

  const by = header.startLine;

  moveBlock(block, by);
  parsed.statements.forEach((each) => (each.line += by));
  parsed.calls.forEach((each) => (each.line += by));
  return parsed;
};

export const createFxFiles = ({ documents, draft }: { documents: SageIniDocuments; draft?: FxDraft }): FxFiles => {
  const kept = new Map<string, { text: string; lines: string[] }>();
  let reads = new Map<string, Promise<{ text: string; lines: string[] }>>();
  const texts = new WeakMap<string[], string>();
  const catalogues = new WeakMap<string[], readonly CatalogueEntry[]>();
  const lastCatalogue = new Map<string, { entries: readonly CatalogueEntry[]; fingerprint: string }>();
  const blockEntries = new Map<string, CatalogueEntry>();

  const readBase = (uri: vscode.Uri) => {
    const key = uri.toString();

    if (key === NEW_DEFINITIONS_URI) {
      return Promise.resolve(NO_FILE);
    }

    let read = reads.get(key);

    if (!read) {
      read = readWorkspaceText(uri).then((text) => {
        let held = kept.get(key);

        if (held?.text !== text) {
          held = { text, lines: text.split(/\r?\n/) };
          kept.set(key, held);
          texts.set(held.lines, text);
        }
        return held;
      });
      reads.set(key, read);
      read.catch(() => reads.delete(key));
    }
    return read;
  };

  const readEntries = (lines: string[]): CatalogueEntry[] =>
    listDefinitionHeaders(lines).flatMap((header) => {
      const text = lines.slice(header.startLine, header.endLine + 1).join('\n');
      let entry = blockEntries.get(text);

      if (!entry) {
        [entry] = readCatalogueEntries(text);
        if (entry) {
          blockEntries.set(text, entry);
        }
      }
      return entry ? [entry] : [];
    });

  const listCatalogue = (key: string, lines: string[]): readonly CatalogueEntry[] => {
    let entries = catalogues.get(lines);

    if (!entries) {
      const next = readEntries(lines);
      const fingerprint = JSON.stringify(next);
      const last = lastCatalogue.get(key);

      entries = last?.fingerprint === fingerprint ? last.entries : next;
      lastCatalogue.set(key, { entries, fingerprint });
      catalogues.set(lines, entries);
    }
    return entries;
  };

  return {
    async read(uri) {
      const key = uri.toString();
      const { lines: base } = await readBase(uri);
      const lines = draft?.has(key) ? draft.apply(key, base) : base;
      const findHeader = (keyword: string, name: string) =>
        listDefinitionHeaders(lines).find((each) => each.keyword === keyword && each.name.toLowerCase() === name.toLowerCase());
      const findAt = (line: number) => listDefinitionHeaders(lines).find((each) => each.startLine === line);
      const read = (header: DefinitionHeader | undefined) => header && readDefinitionBlock(lines, header);

      return {
        lines,
        base,
        get text() {
          let text = texts.get(lines);

          if (text === undefined) {
            text = lines.join('\n');
            texts.set(lines, text);
          }
          return text;
        },
        findHeader,
        findDefinition: (keyword, name) => read(findHeader(keyword, name)),
        readDefinition: (line) => read(findAt(line)),
        async parseAt(line) {
          const schema = await documents.getSchema();
          const header = findAt(line);

          return (header && parseBlock(lines, header, schema)) ?? parseSageIni(lines, schema, { isFragment: isFragmentPath(uri.path) });
        },
        catalogue: () => listCatalogue(key, lines),
      };
    },
    expire() {
      reads = new Map();
    },
  };
};
