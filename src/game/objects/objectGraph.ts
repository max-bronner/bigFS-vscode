import { findReferencedNames, isAudioSentinel } from '../../formats/ini/sageAudioValues';
import { isNotAName } from '../../formats/ini/sageIniReferenceCheck';
import { scanCalls } from '../../formats/ini/sageIniPreprocessor';
import { toCanonicalNamespace } from '../../formats/ini/sageReferenceFields';
import type { SageBlock, SageDocument, SageStatement } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { findAssetReferences } from '../../formats/ini/sageIniAssets';
import type { AssetKind, AssetReference } from '../../formats/ini/sageIniAssets';
import { UNCHECKED_CONTEXT } from '../../formats/ini/sageIniSchema';
import { l10n } from '../../core/l10n';
import { MODULE_SLOTS, listDirectFields, readBlockCard } from './objectBlocks';
import { findGraphRootBlock, findNamingBlocks } from './graphRoots';
import type { BlockCard, BlockField, FieldInput } from './objectBlocks';
import type { ObjectSnapshot } from './objectBlockEdits';

export const MAX_GRAPH_NODES = 150;

export const MAX_GRAPH_DEPTH = 4;

export const MAX_SECTION_DEPTH = 3;

const MODULE_WRAPPERS = ['addmodule', 'replacemodule'];

export interface GraphPlace {
  uri: string;
  line: number;
  kind: 'thisFile' | 'looseFile' | 'archive';
  path: string;
  isReadOnly: boolean;
}

export interface GraphPort {
  id: string;
  name: string;
  namespaces: string[];
  line: number;
  start: number;
  end: number;
  targetKey: string;
  target?: string;
  locked?: string;
  file?: GraphFile;
}

export interface GraphFile {
  kind: AssetKind;
  candidates: string[];
}

export type GraphInput = Exclude<FieldInput, { kind: 'enum' | 'flags' }> | { kind: 'enum' | 'flags' };

export interface GraphRow extends Omit<BlockField, 'input'> {
  input: GraphInput;
  ports: GraphPort[];
  isHeader?: boolean;
}

export interface GraphSlot {
  id: string;
  keyword: string;
  count: number;
}

export interface GraphSection {
  id: string;
  keyword: string;
  name?: string;
  line: number;
  rows: GraphRow[];
  sections: GraphSection[];
  nestedCount: number;
  nestedLine?: number;
  includeCount: number;
  addableBlocks: string[];
  context: string;
  isClosed: boolean;
  isOpenByDefault: boolean;
}

export interface GraphSummaryField {
  keyword: string;
  row?: GraphRow;
}

export interface GraphSummary {
  label: string;
  section: string;
  block: number;
  fields: GraphSummaryField[];
}

export interface GraphWrapper {
  keyword: string;
  name?: string;
  line: number;
}

export interface GraphNode {
  id: string;
  kind: 'object' | 'module' | 'definition' | 'missing' | 'file';
  keyword: string;
  namespace?: string;
  title: string;
  moduleType?: string;
  moduleTag?: string;
  order?: number;
  place?: GraphPlace;
  rows: GraphRow[];
  slots: GraphSlot[];
  sections: GraphSection[];
  summaries: GraphSummary[];
  nestedCount: number;
  nestedLine?: number;
  includeCount: number;
  addableBlocks: string[];
  context?: string;
  isClosed: boolean;
  depth: number;
  wrapper?: GraphWrapper;
  file?: GraphFile;
  isPinned?: true;
}

export interface GraphWire {
  id: string;
  from: string;
  to: string;
  kind: 'reference' | 'module';
}

export interface GraphCut {
  nodes: boolean;
  depth: boolean;
  users?: number;
}

export interface ObjectGraph {
  name: string;
  keyword: string;
  nodes: GraphNode[];
  wires: GraphWire[];
  cut: GraphCut;
  moduleTypes: Record<string, string[]>;
  inputValues: Record<string, string[]>;
  addableFields: Record<string, string[]>;
}

export const listAddableFields = (graph: Pick<ObjectGraph, 'addableFields'>, block: { context?: string }): string[] =>
  (block.context !== undefined && graph.addableFields[block.context]) || [];

export const toFieldInput = ({ keyword, input }: Pick<GraphRow, 'keyword' | 'input'>, inputValues: ObjectGraph['inputValues']): FieldInput =>
  input.kind === 'enum' || input.kind === 'flags' ? { kind: input.kind, values: inputValues[toKey(keyword)] ?? [] } : (input as FieldInput);

export interface BuiltObjectGraph {
  graph: ObjectGraph;
  snapshots: Record<string, ObjectSnapshot>;
}

export interface ResolvedDefinition {
  name: string;
  keyword: string;
  place: GraphPlace;
  parsed: SageDocument;
  lines: string[];
}

export type DefinitionResolver = (
  namespace: string,
  name: string,
) => Promise<ResolvedDefinition | undefined>;

export type FileResolver = (file: GraphFile) => Promise<GraphPlace | undefined>;

export interface ObjectGraphSource {
  schema: SageIniSchema;
  parsed: SageDocument;
  lines: string[];
  line: number;
  place: GraphPlace;
  resolveMacro: (name: string) => string | undefined;
  resolve: DefinitionResolver;
  resolveFile?: FileResolver;
  expanded: ReadonlySet<string>;
  sections?: Readonly<Record<string, boolean>>;
  maxNodes?: number;
  maxDepth?: number;
  maxSectionDepth?: number;
  users?: readonly ResolvedDefinition[];
  moreUsers?: number;
  pinned?: readonly string[];
}

const toKey = (text: string) => text.toLowerCase();

export const getPinnedKey = (namespace: string, name: string): string =>
  `${toKey(toCanonicalNamespace(namespace))}:${toKey(name)}`;

export const getDefinitionNodeId = (namespace: string, name: string): string => `def:${getPinnedKey(namespace, name)}`;

const getModuleNodeId = (block: SageBlock): string => {
  if (block.moduleTag) {
    return `module:tag:${toKey(block.moduleTag)}`;
  }

  const type = block.moduleType && `:${toKey(block.moduleType).replace(/[^a-z0-9_.=-]+/g, '_')}`;

  return `module:${toKey(block.keyword)}${type || ''}`;
};

const makeUnique = (id: string, isTaken: (id: string) => boolean): string => {
  let unique = id;

  for (let count = 2; isTaken(unique); count++) {
    unique = `${id}#${count}`;
  }
  return unique;
};

const NAME_TOKEN = /^[^#\s"]+$/;

const listCallSpans = (statement: SageStatement) => {
  let content = '';

  for (const value of statement.values) {
    content = `${content.padEnd(value.start)}${value.text}`;
  }
  return scanCalls(content, statement.line);
};

export const listWiredNames = (
  statement: SageStatement,
  schema: SageIniSchema,
  resolveMacro: (name: string) => string | undefined,
) => {
  const calls = statement.values.some((value) => value.text.includes('#')) ? listCallSpans(statement) : [];

  return findReferencedNames(statement, schema).filter((reference) => {
    const named = resolveMacro(reference.name)?.trim().split(/\s+/)[0] ?? reference.name;

    return (
      NAME_TOKEN.test(reference.name) &&
      NAME_TOKEN.test(named) &&
      !calls.some((call) => call.start <= reference.start && reference.start < call.end) &&
      !(reference.isAudio ? isAudioSentinel(named) : isNotAName(named))
    );
  });
};

interface PendingPort {
  port: GraphPort;
  name: string;
  depth: number;
  isFileShown?: boolean;
  isNear?: boolean;
  isParent?: boolean;
}

interface SummarySpec {
  label: string;
  owner: string;
  pick(children: readonly SageBlock[], schema: SageIniSchema): SageBlock | undefined;
  fields: string[];
}

const isOffered = (schema: SageIniSchema, block: SageBlock, field: string) =>
  schema
    .getContextKeywords(block.context)
    .some((keyword) => keyword.kind === 'field' && keyword.name.toLowerCase() === field.toLowerCase());

const findChild = (children: readonly SageBlock[], keyword: string) =>
  children.find((child) => child.keyword.toLowerCase() === keyword);

const SUMMARIES: SummarySpec[] = [
  {
    label: 'Damage',
    owner: 'weapon',
    pick: (children, schema) => children.find((child) => isOffered(schema, child, 'Damage')),
    fields: ['Damage', 'Radius', 'DamageType'],
  },
  {
    label: 'Model',
    owner: 'draw',
    pick: (children) => findChild(children, 'defaultmodelconditionstate') ?? findChild(children, 'modelconditionstate'),
    fields: ['Model'],
  },
];

const listAddableBlocks = (schema: SageIniSchema, block: SageBlock): string[] =>
  block.context === UNCHECKED_CONTEXT
    ? []
    : [
        ...new Set(
          schema
            .getContextKeywords(block.context)
            .filter((keyword) => keyword.kind === 'block')
            .map((keyword) => keyword.name),
        ),
      ].sort((a, b) => a.localeCompare(b));

export const listNodeRows = (node: Pick<GraphNode, 'rows' | 'sections'>): GraphRow[] => {
  const rows = [...node.rows];
  const visit = (sections: readonly GraphSection[]) => {
    for (const section of sections) {
      rows.push(...section.rows);
      visit(section.sections);
    }
  };

  visit(node.sections);
  return rows;
};

export const listNodeSections = (node: Pick<GraphNode, 'sections'>): GraphSection[] =>
  node.sections.flatMap((section) => [section, ...listNodeSections(section)]);

const modelsByDocument = new WeakMap<SageDocument, Map<number, AssetReference>>();

const findModelReference = (document: SageDocument, line: number): AssetReference | undefined => {
  let models = modelsByDocument.get(document);

  if (!models) {
    models = new Map(
      findAssetReferences(document)
        .filter((reference) => reference.kind === 'model')
        .map((reference) => [reference.line, reference]),
    );
    modelsByDocument.set(document, models);
  }
  return models.get(line);
};

const headersByDocument = new WeakMap<SageDocument, Map<SageBlock, SageStatement>>();

const findHeaderStatement = (document: SageDocument, block: SageBlock): SageStatement | undefined => {
  let headers = headersByDocument.get(document);

  if (!headers) {
    headers = new Map();
    for (const statement of document.statements) {
      if (statement.block && statement.line === statement.block.startLine && !headers.has(statement.block)) {
        headers.set(statement.block, statement);
      }
    }
    headersByDocument.set(document, headers);
  }
  return headers.get(block);
};

export const buildObjectGraph = async (
  source: ObjectGraphSource,
): Promise<BuiltObjectGraph | undefined> => {
  const { schema, parsed, lines, resolveMacro, resolve, expanded } = source;
  const maxNodes = source.maxNodes ?? MAX_GRAPH_NODES;
  const maxDepth = source.maxDepth ?? MAX_GRAPH_DEPTH;
  const maxSectionDepth = source.maxSectionDepth ?? MAX_SECTION_DEPTH;
  const object = findGraphRootBlock(parsed, source.line);

  if (!object) {
    return undefined;
  }

  const nodes: GraphNode[] = [];
  const wires: GraphWire[] = [];
  const cut: GraphCut = { nodes: false, depth: false };
  const pending: PendingPort[] = [];
  const byId = new Map<string, GraphNode>();
  const settled = new Map<string, string | undefined>();
  const snapshots: Record<string, ObjectSnapshot> = {};
  const nearBlocks = new Set<SageBlock>();
  const openBlocks = new Set<SageBlock>();
  const hiddenBlocks = new Set<SageBlock>();
  const [name = ''] = (object.name ?? '').split(/\s+/);
  const objectSnapshot: ObjectSnapshot = {
    startLine: object.startLine,
    lines: lines.slice(object.startLine, object.endLine + 1),
  };

  const inputValues: Record<string, string[]> = {};
  const addableFields: Record<string, string[]> = {};
  const shareInput = ({ keyword, input }: BlockField): GraphInput => {
    if (input.kind !== 'enum' && input.kind !== 'flags') {
      return input;
    }
    inputValues[toKey(keyword)] ??= input.values;
    return { kind: input.kind };
  };
  const readCard = (document: SageDocument, documentLines: string[], block: SageBlock): BlockCard => {
    const card = readBlockCard(schema, document, documentLines, block, resolveMacro);

    addableFields[card.context] ??= card.addableFields;
    return card;
  };

  const add = (node: GraphNode) => {
    nodes.push(node);
    byId.set(node.id, node);
  };

  const readRows = (
    card: BlockCard,
    block: SageBlock,
    document: SageDocument,
    owner: string,
    depth: number,
    lockAll: string | undefined,
    isFileShown: boolean,
  ): GraphRow[] => {
    const occurrences = new Map<string, number>();
    const rows: GraphRow[] = [];
    const makePorts = (statement: SageStatement, rowKey: string) =>
      listWiredNames(statement, schema, resolveMacro).map((reference, at) => {
        const namespaces = reference.namespaces.map(toCanonicalNamespace);
        const macro = resolveMacro(reference.name);
        const named = macro?.trim().split(/\s+/)[0] ?? reference.name;
        const port: GraphPort = {
          id: `${owner}/${rowKey}/${at}`,
          name: reference.name,
          namespaces,
          line: statement.line,
          start: reference.start,
          end: reference.end,
          targetKey: `${namespaces.map(toKey).join('|')}/${toKey(named)}`,
          locked:
            lockAll ??
            (macro === undefined
              ? undefined
              : l10n.t('{0} is a macro ({1}); change its #define instead', reference.name, macro)),
        };

        pending.push({ port, name: named, depth: depth + 1, isNear: nearBlocks.has(block), isParent: rowKey === 'header' });
        return port;
      });
    const makeFilePort = (statement: SageStatement, rowKey: string): GraphPort[] => {
      const model = source.resolveFile && findModelReference(document, statement.line);

      if (!model) {
        return [];
      }

      const port: GraphPort = {
        id: `${owner}/${rowKey}/file`,
        name: model.name,
        namespaces: ['Model'],
        line: statement.line,
        start: model.start,
        end: model.end,
        targetKey: `file:${model.kind}/${model.candidates[0]}`,
        locked: lockAll ?? l10n.t('{0} names a file; type another name in {1} to change it', model.name, statement.keyword.text),
        file: { kind: model.kind, candidates: model.candidates },
      };

      pending.push({ port, name: model.name, depth: depth + 1, isFileShown });
      return [port];
    };
    const header = findHeaderStatement(document, block);
    const headerPorts = header ? makePorts(header, 'header') : [];

    if (headerPorts.length) {
      rows.push({
        line: block.startLine,
        keyword: block.keyword,
        value: headerPorts.map((port) => port.name).join(' '),
        input: { kind: 'text' },
        ports: headerPorts,
        isHeader: true,
      });
    }

    const statements = listDirectFields(document, block);

    card.fields.forEach((field, at) => {
      const keyword = toKey(field.keyword);
      const occurrence = occurrences.get(keyword) ?? 0;
      const rowKey = `${keyword}#${occurrence}`;

      occurrences.set(keyword, occurrence + 1);
      rows.push({
        ...field,
        input: shareInput(field),
        ports: [...makePorts(statements[at], rowKey), ...makeFilePort(statements[at], rowKey)],
      });
    });
    return rows;
  };

  const readSections = (
    block: SageBlock,
    document: SageDocument,
    documentLines: string[],
    owner: string,
    level: number,
    depth: number,
    lockAll: string | undefined,
    open: ReadonlySet<SageBlock>,
    isParentShown: boolean,
  ): GraphSection[] => {
    const occurrences = new Map<string, number>();

    return block.children.flatMap((child) => {
      const card = readCard(document, documentLines, child);
      const keyword = toKey(child.keyword);
      const occurrence = occurrences.get(keyword) ?? 0;
      const id = `${owner}/${keyword}#${occurrence}`;
      const isOpenByDefault = open.has(child) || openBlocks.has(child);
      const isDeepest = level >= maxSectionDepth;
      const isShown = isParentShown && (source.sections?.[id] ?? isOpenByDefault);

      occurrences.set(keyword, occurrence + 1);
      if (hiddenBlocks.has(child)) {
        return [];
      }
      return {
        id,
        keyword: child.keyword,
        name: child.name,
        line: child.startLine,
        rows: readRows(card, child, document, id, depth, lockAll, isShown),
        sections: isDeepest ? [] : readSections(child, document, documentLines, id, level + 1, depth, lockAll, open, isShown),
        nestedCount: isDeepest ? card.nestedCount : 0,
        nestedLine: isDeepest ? card.nestedLine : undefined,
        includeCount: card.includes.length,
        addableBlocks: isDeepest ? [] : listAddableBlocks(schema, child),
        context: card.context,
        isClosed: card.isClosed,
        isOpenByDefault,
      };
    });
  };

  const pickSummaryBlocks = (block: SageBlock) =>
    SUMMARIES.flatMap((spec) => {
      const picked = spec.owner === toKey(block.keyword) ? spec.pick(block.children, schema) : undefined;

      return picked ? [{ spec, block: picked }] : [];
    });

  const fillNode = (
    node: GraphNode,
    card: BlockCard,
    block: SageBlock,
    document: SageDocument,
    documentLines: string[],
    lockAll: string | undefined,
  ) => {
    const picked = pickSummaryBlocks(block).filter((each) => !hiddenBlocks.has(each.block));
    const sections = readSections(block, document, documentLines, node.id, 1, node.depth, lockAll, new Set(picked.map((each) => each.block)), true);

    node.rows = readRows(card, block, document, node.id, node.depth, lockAll, true);
    node.sections = sections;
    node.addableBlocks = listAddableBlocks(schema, block);
    node.nestedCount = 0;
    node.nestedLine = undefined;
    node.summaries = picked.map(({ spec, block: summarised }) => {
      const section = sections.find((each) => each.line === summarised.startLine)!;

      return {
        label: spec.label,
        section: section.id,
        block: section.line,
        fields: spec.fields
          .filter((field) => isOffered(schema, summarised, field))
          .map((field) => ({ keyword: field, row: section.rows.find((row) => toKey(row.keyword) === toKey(field)) })),
      };
    });
  };

  const own = readCard(parsed, lines, object);
  const objectPlace = { ...source.place, line: object.startLine };
  const objectNode: GraphNode = {
    id: 'object',
    kind: 'object',
    keyword: object.keyword,
    namespace: toCanonicalNamespace(object.keyword),
    title: name,
    place: objectPlace,
    rows: [],
    slots: [],
    sections: [],
    summaries: [],
    nestedCount: 0,
    includeCount: own.includes.length,
    addableBlocks: [],
    context: own.context,
    isClosed: object.isClosed,
    depth: 0,
  };
  const ownLock = source.place.isReadOnly ? l10n.t('{0} is read-only', source.place.path) : undefined;

  add(objectNode);
  snapshots[objectNode.id] = objectSnapshot;
  objectNode.rows = readRows(own, object, parsed, 'object', 0, ownLock, true);

  const slotsByKey = new Map<string, GraphSlot>();

  object.children.forEach((child, at) => {
    const wrapped = MODULE_WRAPPERS.includes(toKey(child.keyword)) && child.children.length ? child.children : undefined;

    for (const module of wrapped ?? [child]) {
      const card = readCard(parsed, lines, module);
      const keyword = toKey(module.keyword);
      const id = makeUnique(getModuleNodeId(module), (each) => byId.has(each));
      let slot = slotsByKey.get(keyword);

      if (!slot) {
        slot = { id: `object/slot:${keyword}`, keyword: module.keyword, count: 0 };
        slotsByKey.set(keyword, slot);
        objectNode.slots.push(slot);
      }
      slot.count += 1;

      const node: GraphNode = {
        id,
        kind: 'module',
        keyword: module.keyword,
        title: module.moduleType ?? module.keyword,
        moduleType: module.moduleType,
        moduleTag: module.moduleTag,
        order: at + 1,
        place: { ...objectPlace, line: module.startLine },
        rows: [],
        slots: [],
        sections: [],
        summaries: [],
        nestedCount: card.nestedCount,
        nestedLine: card.nestedLine,
        includeCount: card.includes.length,
        addableBlocks: [],
        context: card.context,
        isClosed: card.isClosed,
        depth: 0,
        wrapper: wrapped && { keyword: child.keyword, name: child.name, line: child.startLine },
      };

      add(node);
      snapshots[node.id] = objectSnapshot;
      fillNode(node, card, module, parsed, lines, ownLock);
      wires.push({ id: `${slot.id}>${node.id}`, from: slot.id, to: node.id, kind: 'module' });
    }
  });

  const objectKey = getDefinitionNodeId(objectNode.namespace!, name);

  const isNamingRoot = (statement: SageStatement) =>
    listWiredNames(statement, schema, resolveMacro).some((reference) => {
      const named = resolveMacro(reference.name)?.trim().split(/\s+/)[0] ?? reference.name;

      return reference.namespaces.some((namespace) => getDefinitionNodeId(namespace, named) === objectKey);
    });

  const loadFile = async (
    { port, name: named, depth, isFileShown }: PendingPort,
    file: GraphFile,
  ): Promise<string | undefined> => {
    if ((depth > 1 || !isFileShown) && !expanded.has(port.targetKey)) {
      return undefined;
    }
    if (nodes.length >= maxNodes) {
      cut.nodes = true;
      return undefined;
    }

    const place = await source.resolveFile!(file);
    const id = place ? `file:${file.kind}:${file.candidates[0]}` : `missing:${toKey(port.namespaces[0])}:${toKey(named)}`;

    add({
      id,
      kind: place ? 'file' : 'missing',
      keyword: port.namespaces[0],
      namespace: port.namespaces[0],
      title: named,
      place,
      rows: [],
      slots: [],
      sections: [],
      summaries: [],
      nestedCount: 0,
      includeCount: 0,
      addableBlocks: [],
      isClosed: true,
      depth,
      file,
    });
    settled.set(port.targetKey, id);
    return id;
  };

  const addDefinition = (found: ResolvedDefinition, depth: number, isUser = false): string | undefined => {
    const namespace = toCanonicalNamespace(found.keyword);
    const id = getDefinitionNodeId(namespace, found.name);

    if (id === objectKey) {
      return 'object';
    }
    if (byId.has(id)) {
      return id;
    }

    const block = found.parsed.blocks.find(
      (each) =>
        each.startLine === found.place.line &&
        toKey(each.keyword) === toKey(found.keyword) &&
        toKey(each.name?.split(/\s+/)[0] ?? '') === toKey(found.name),
    );

    if (!block) {
      return undefined;
    }

    const card = readCard(found.parsed, found.lines, block);
    const node: GraphNode = {
      id,
      kind: 'definition',
      keyword: block.keyword,
      namespace,
      title: found.name,
      place: found.place,
      rows: [],
      slots: [],
      sections: [],
      summaries: [],
      nestedCount: card.nestedCount,
      nestedLine: card.nestedLine,
      includeCount: card.includes.length,
      addableBlocks: [],
      context: card.context,
      isClosed: card.isClosed,
      depth,
    };
    const lock = found.place.isReadOnly ? l10n.t('{0} is read-only', found.place.path) : undefined;

    add(node);
    snapshots[id] = {
      startLine: block.startLine,
      lines: found.lines.slice(block.startLine, block.endLine + 1),
    };
    if (isUser) {
      const naming = findNamingBlocks(found.parsed, block, isNamingRoot);

      const hidden = block.children.filter((child) => !naming.open.has(child));

      for (const each of naming.naming) {
        if (each !== block || toKey(block.keyword) === 'commandbutton') {
          nearBlocks.add(each);
        }
      }
      naming.open.forEach((each) => openBlocks.add(each));
      hidden.forEach((each) => hiddenBlocks.add(each));
      fillNode(node, card, block, found.parsed, found.lines, lock);
      node.nestedCount = hidden.length;
      node.nestedLine = hidden[0]?.startLine;
      return id;
    }
    fillNode(node, card, block, found.parsed, found.lines, lock);
    return id;
  };

  const load = async (pending: PendingPort): Promise<string | undefined> => {
    const { port, name: named, depth, isParent } = pending;

    if (settled.has(port.targetKey)) {
      return settled.get(port.targetKey);
    }
    if (port.file) {
      return loadFile(pending, port.file);
    }

    const known = port.namespaces
      .map((namespace) => getDefinitionNodeId(namespace, named))
      .find((id) => id === objectKey || byId.has(id));

    if (known) {
      settled.set(port.targetKey, known === objectKey ? 'object' : known);
      return settled.get(port.targetKey);
    }
    if (depth > 1 && !pending.isNear && !isParent && !expanded.has(port.targetKey)) {
      return undefined;
    }
    if (depth > maxDepth) {
      cut.depth = true;
      return undefined;
    }
    if (nodes.length >= maxNodes) {
      cut.nodes = true;
      return undefined;
    }

    let found: ResolvedDefinition | undefined;

    for (const namespace of port.namespaces) {
      found = await resolve(namespace, named);
      if (found) {
        break;
      }
    }

    if (!found) {
      const namespace = port.namespaces[0] ?? '';
      const id = `missing:${toKey(namespace)}:${toKey(named)}`;

      if (!byId.has(id)) {
        add({
          id,
          kind: 'missing',
          keyword: namespace,
          namespace,
          title: named,
          rows: [],
          slots: [],
          sections: [],
          summaries: [],
          nestedCount: 0,
          includeCount: 0,
          addableBlocks: [],
          isClosed: true,
          depth,
        });
      }
      settled.set(port.targetKey, id);
      return id;
    }

    const id = addDefinition(found, depth);

    settled.set(port.targetKey, id);
    return id;
  };

  for (const user of source.users ?? []) {
    if (nodes.length >= maxNodes) {
      cut.nodes = true;
      break;
    }
    addDefinition(user, 1, true);
  }
  if (source.moreUsers) {
    cut.users = source.moreUsers;
  }
  let loaded = 0;
  const loadPending = async () => {
    for (; loaded < pending.length; loaded++) {
      const target = await load(pending[loaded]);

      if (target) {
        const { port } = pending[loaded];

        port.target = target;
        wires.push({ id: `${port.id}>${target}`, from: port.id, to: target, kind: 'reference' });
      }
    }
  };

  await loadPending();
  for (const key of source.pinned ?? []) {
    const at = key.indexOf(':');
    const found = at > 0 ? await resolve(key.slice(0, at), key.slice(at + 1)) : undefined;

    if (nodes.length >= maxNodes) {
      cut.nodes = true;
      break;
    }

    const id = found && !byId.has(getDefinitionNodeId(found.keyword, found.name)) ? addDefinition(found, 1) : undefined;
    const node = id ? byId.get(id) : undefined;

    if (node?.kind === 'definition') {
      node.isPinned = true;
    }
  }
  await loadPending();
  for (const { port } of pending) {
    const target = port.file && !port.target ? settled.get(port.targetKey) : undefined;

    if (target) {
      port.target = target;
      wires.push({ id: `${port.id}>${target}`, from: port.id, to: target, kind: 'reference' });
    }
  }

  const graph: ObjectGraph = {
    name,
    keyword: object.keyword,
    nodes,
    wires,
    cut,
    moduleTypes: Object.fromEntries(
      MODULE_SLOTS.map((slot) => [
        slot,
        [...schema.getSlotTypes(slot)].sort((a, b) => a.localeCompare(b)),
      ]),
    ),
    inputValues,
    addableFields,
  };

  return { graph, snapshots };
};

export const findGraphPort = (
  graph: ObjectGraph,
  id: string,
): { node: GraphNode; port: GraphPort } | undefined => {
  for (const node of graph.nodes) {
    for (const row of listNodeRows(node)) {
      const port = row.ports.find((each) => each.id === id);

      if (port) {
        return { node, port };
      }
    }
  }
  return undefined;
};

export const canWire = (port: GraphPort, node: GraphNode): boolean =>
  (node.kind === 'definition' || node.kind === 'object') &&
  node.namespace !== undefined &&
  port.namespaces.some((namespace) => toKey(namespace) === toKey(node.namespace!));

export const canAddContent = (
  graph: Pick<ObjectGraph, 'addableFields'>,
  node: GraphNode,
  section?: Pick<GraphSection, 'isClosed' | 'context' | 'addableBlocks'>,
): boolean => {
  const block = section ?? node;

  return (
    (node.kind === 'object' || node.kind === 'module' || node.kind === 'definition') &&
    block.isClosed &&
    listAddableFields(graph, block).length + block.addableBlocks.length > 0 &&
    !node.place?.isReadOnly
  );
};

export const findNodeBlock = (
  node: GraphNode,
  line: number,
): Pick<GraphSection, 'isClosed' | 'addableBlocks' | 'keyword'> & { context?: string } | undefined =>
  node.place?.line === line ? node : listNodeSections(node).find((section) => section.line === line);
