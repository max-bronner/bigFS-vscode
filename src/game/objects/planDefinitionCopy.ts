import type { FileEdit } from '../../core/fileEdits';
import { findFileEditConflict } from '../../core/fileEdits';
import { planAppend } from '../../core/lineEdit';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';
import { toCanonicalNamespace } from '../../formats/ini/sageReferenceFields';
import { duplicateDefinition } from './duplicateDefinition';

export type CopyMode = 'copy' | 'override';

export const COPY_NAME_PATTERN = /^[A-Za-z0-9_.-]+$/;

export const deriveModPrefix = (folderName: string): string =>
  folderName
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join('') || 'Mod';

export const suggestCopyName = (
  name: string,
  prefix: string,
  isTaken: (name: string) => boolean | string | undefined,
): string => {
  const base = name.toLowerCase().startsWith(`${prefix.toLowerCase()}_`) ? name : `${prefix}_${name}`;

  if (!isTaken(base)) {
    return base;
  }

  let number = 2;

  while (isTaken(`${base}_${number}`)) {
    number += 1;
  }
  return `${base}_${number}`;
};

const RESERVED_FILE_NAMES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

export const checkCopyName = (
  name: string,
  namespace: string,
  isTaken: (name: string) => boolean | string | undefined,
  isFileName = false,
): string | undefined => {
  if (!COPY_NAME_PATTERN.test(name)) {
    return l10n.t('One word: letters, digits, _ . -');
  }
  if (isFileName && RESERVED_FILE_NAMES.test(name)) {
    return l10n.t('{0} cannot name a file on Windows, which keeps it for a device', name);
  }

  const taken = isTaken(name);

  return typeof taken === 'string'
    ? l10n.t('{0} already exists in {1}', name, taken)
    : taken
      ? l10n.t('A {0} named {1} exists already', namespace, name)
      : undefined;
};

export const isNameInLines = (lines: readonly string[], namespace: string, name: string): boolean => {
  const wanted = namespace.toLowerCase();
  const wantedName = name.toLowerCase();

  return lines.some((line) => {
    const header = /^\s*([A-Za-z]\w*)\s+([^\s;=]+)/.exec(line);

    return !!header && header[2].toLowerCase() === wantedName && toCanonicalNamespace(header[1]).toLowerCase() === wanted;
  });
};

export interface PlacementSource {
  entryPath: string;
  loadingFolder?: string;
}

export const listCopyPlacements = (
  source: PlacementSource,
  name: string,
  mode: CopyMode,
  modEntryPaths: readonly string[],
): string[] => {
  const { entryPath, loadingFolder } = source;

  if (mode === 'override' || !loadingFolder) {
    return [entryPath];
  }

  const folder = entryPath.slice(0, entryPath.lastIndexOf('/') + 1);
  const seen = new Set<string>();

  return [`${folder}${name}.ini`, entryPath, ...modEntryPaths.filter((path) => path.toLowerCase().startsWith(`${loadingFolder}/`) && path.toLowerCase().endsWith('.ini'))].filter(
    (path) => {
      const key = path.toLowerCase();
      const isNew = !seen.has(key);

      seen.add(key);
      return isNew;
    },
  );
};

export type PlacementHolder = { kind: 'none' } | { kind: 'mod' } | { kind: 'game'; lineCount: number };

export const describePlacement = (entryPath: string, holder: PlacementHolder): string =>
  holder.kind === 'none'
    ? l10n.t('creates a new file')
    : holder.kind === 'mod'
      ? l10n.t("adds to the mod's copy")
      : l10n.t("creates a copy of the game's whole {0} ({1}), which replaces it from then on", entryPath, formatCount(holder.lineCount, l10n.t('line'), l10n.t('lines')));

export interface CopiedDefinition {
  lines: readonly string[];
  startLine: number;
  endLine: number;
}

export type CopyTarget =
  | { kind: 'append'; uri: string; version: number; lines: readonly string[] }
  | {
      kind: 'create';
      uri: string;
      lines: readonly string[];
      holdsDefinition: boolean;
    };

export interface RewiredPort {
  line: number;
  start: number;
  end: number;
  name: string;
}

export interface RewiredFile {
  uri: string;
  version: number;
  lines: readonly string[];
  ports: readonly RewiredPort[];
  isCreated?: boolean;
}

export interface DefinitionCopyRequest {
  mode: CopyMode;
  name: string;
  definition: CopiedDefinition;
  target: CopyTarget;
  rewired: readonly RewiredFile[];
  before?: readonly string[];
  isPinned?: boolean;
}

const copyBlock = ({ lines, startLine, endLine }: CopiedDefinition, mode: CopyMode, name: string): string[] => {
  const body = lines.slice(startLine + 1, endLine + 1);

  return mode === 'override'
    ? [lines[startLine], ...body]
    : [...duplicateDefinition([...lines], startLine, startLine, name).lines, ...body];
};

const planRewires = (file: RewiredFile, name: string): FileEdit[] | undefined => {
  const byLine = new Map<number, RewiredPort[]>();

  for (const port of file.ports) {
    if (file.lines[port.line]?.slice(port.start, port.end) !== port.name) {
      return undefined;
    }
    byLine.set(port.line, [...(byLine.get(port.line) ?? []), port]);
  }
  return [...byLine].map(([line, ports]) => ({
    kind: 'edit',
    uri: file.uri,
    version: file.version,
    edit: {
      line,
      remove: 1,
      insert: [
        [...ports]
          .sort((a, b) => b.start - a.start)
          .reduce((text, port) => text.slice(0, port.start) + name + text.slice(port.end), file.lines[line]),
      ],
    },
  }));
};

const writeRewires = (lines: readonly string[], rewires: readonly FileEdit[]): string[] => {
  const written = [...lines];

  for (const each of rewires) {
    if (each.kind === 'edit') {
      written.splice(each.edit.line, each.edit.remove, ...each.edit.insert);
    }
  }
  return written;
};

const trimEnd = (lines: string[]): string[] => {
  let end = lines.length;

  while (end && lines[end - 1] === '') {
    end -= 1;
  }
  return lines.slice(0, end);
};

export const planDefinitionCopy = (request: DefinitionCopyRequest): FileEdit[] | string => {
  const { mode, name, definition, target, rewired, before } = request;

  if (mode === 'copy' && !COPY_NAME_PATTERN.test(name)) {
    return l10n.t('{0} cannot be written as a name', name);
  }
  if (mode === 'copy' && !request.isPinned && !rewired.some((file) => file.ports.length)) {
    return l10n.t('Nothing writable names the definition, so a copy would not be used');
  }

  const copied = copyBlock(definition, mode, name);
  const block = before?.length ? [...before, '', ...copied] : copied;
  const rewires: FileEdit[] = [];
  const createdLines = new Map<string, string[]>();

  for (const file of mode === 'copy' ? rewired : []) {
    const planned = planRewires(file, name);

    if (!planned) {
      return l10n.t('The file changed since the graph was drawn');
    }
    if (file.isCreated) {
      createdLines.set(file.uri, writeRewires(file.lines, planned));
    } else {
      rewires.push(...planned);
    }
  }

  const edits: FileEdit[] = [];
  let merged: FileEdit | undefined;

  if (target.kind === 'append') {
    const last = target.lines.length - 1;

    merged = rewires.find(
      (each) => each.kind === 'edit' && each.uri === target.uri && each.edit.line === last && target.lines[last] !== '',
    );

    const lines = merged?.kind === 'edit' ? [...target.lines.slice(0, last), ...merged.edit.insert] : target.lines;

    edits.push({ kind: 'edit', uri: target.uri, version: target.version, edit: planAppend(lines, block) });
  } else {
    const lines = createdLines.get(target.uri) ?? [...target.lines];

    createdLines.delete(target.uri);
    if (!(mode === 'override' && target.holdsDefinition)) {
      const { line, remove, insert } = planAppend(lines, block);

      lines.splice(line, remove, ...insert);
    }
    edits.push({ kind: 'create', uri: target.uri, lines: trimEnd(lines) });
  }
  edits.push(...[...createdLines].map(([uri, lines]): FileEdit => ({ kind: 'create', uri, lines: trimEnd(lines) })));
  edits.push(...rewires.filter((each) => each !== merged));
  return findFileEditConflict(edits) ?? edits;
};

export const countNamingDefinitions = (
  uses: readonly { uri: string; line: number }[],
  findOwnerLine: (uri: string, line: number) => number | undefined,
): number => new Set(uses.map(({ uri, line }) => `${uri}#${findOwnerLine(uri, line) ?? `line ${line}`}`)).size;
