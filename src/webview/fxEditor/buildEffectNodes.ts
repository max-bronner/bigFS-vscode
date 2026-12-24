import type { ComposedEffect, EffectDefinition, EffectDefinitionKind, EffectField, EffectReference } from '../../game/fx/composedEffect';
import type { EffectFieldPlace } from '../../game/fx/composedEffectEdits';
import type { FxReference } from '../../game/fx/fxField';
import type { Selection } from './page';

export type EffectNodeKind = EffectDefinitionKind | 'sound' | 'texture' | 'stub';

export type WiredReference = Extract<FxReference, 'particleSystem' | 'fxList' | 'audioEvent' | 'texture'>;

export interface EffectPort {
  id: string;
  definition: string;
  definitionName: string;
  place: EffectFieldPlace;
  references: WiredReference;
  field: string;
  name?: string;
  target?: string;
  isEditable: boolean;
}

export interface EffectNodeRow {
  keyword: string;
  detail?: string;
  block?: number;
  nuggetIndex?: number;
  port?: EffectPort;
}

export interface EffectNode {
  id: string;
  kind: EffectNodeKind;
  label: string;
  definition?: string;
  isReadOnly: boolean;
  isEditable: boolean;
  rows: EffectNodeRow[];
  ports: EffectPort[];
  texture?: string;
  textureField?: EffectFieldPlace;
  shader?: string;
  stub?: { references: WiredReference; reason: StubReason };
}

export interface EffectNodeWire {
  id: string;
  from: string;
  to: string;
  isMissing: boolean;
}

export interface EffectNodes {
  root: string;
  nodes: EffectNode[];
  wires: EffectNodeWire[];
}

const WIRED: Readonly<Record<string, WiredReference>> = {
  particleSystem: 'particleSystem',
  fxList: 'fxList',
  audioEvent: 'audioEvent',
  texture: 'texture',
};

const SYSTEM_TEXTURE_FIELD = 'particlename';

const PARTICLE_SYS_BONE = 'particlesysbone';

const LEAF_KINDS: Partial<Record<WiredReference, EffectNodeKind>> = { audioEvent: 'sound', texture: 'texture' };

export type StubReason = 'missing' | 'cutoff';

const getTargetId = (references: WiredReference, reference: EffectReference, stubs: Map<string, StubReason>): string => {
  if (reference.target) {
    return reference.target;
  }

  const leaf = LEAF_KINDS[references];

  if (leaf && reference.status !== 'missing') {
    return `${leaf}:${reference.name.toLowerCase()}`;
  }

  const id = `stub:${references}:${reference.name.toLowerCase()}`;

  stubs.set(id, reference.status === 'missing' ? 'missing' : 'cutoff');
  return id;
};

const toPort = (definition: EffectDefinition, block: number, field: EffectField, isEditable: boolean, stubs: Map<string, StubReason>): EffectPort | undefined => {
  const references = field.name.toLowerCase() === PARTICLE_SYS_BONE ? 'particleSystem' : field.descriptor.references && WIRED[field.descriptor.references];

  if (!references) {
    return undefined;
  }

  const reference = field.references[0];
  const place: EffectFieldPlace = { block, field: field.name, ...(field.line === undefined ? {} : { line: field.line }) };

  return {
    id: `${definition.id}@${block}:${field.name.toLowerCase()}:${field.line ?? ''}`,
    definition: definition.id,
    definitionName: definition.name,
    place,
    references,
    field: field.name,
    ...(reference ? { name: reference.name, target: getTargetId(references, reference, stubs) } : {}),
    isEditable,
  };
};

const readFieldValue = (fields: readonly EffectField[], name: string): string | undefined => {
  const field = fields.find((each) => each.name.toLowerCase() === name);

  return field?.value ?? field?.descriptor.defaultValue;
};

const buildSystemNode = (definition: EffectDefinition, base: EffectNode, stubs: Map<string, StubReason>): EffectNode => {
  const isEditable = definition.form === 'block';
  const blocks =
    definition.form === 'flat'
      ? [{ line: definition.source.startLine, fields: definition.fields }]
      : definition.modules.map((module) => ({ line: module.line, fields: module.fields }));
  const ports = blocks.flatMap(({ line, fields }) =>
    fields.flatMap((field) => {
      const port = field.name.toLowerCase() === SYSTEM_TEXTURE_FIELD ? undefined : toPort(definition, line, field, isEditable, stubs);

      return port && (port.references === 'particleSystem' || port.references === 'fxList') ? [port] : [];
    }),
  );
  const systemModule = definition.modules.find((module) => module.slot === 'System');
  const system = definition.form === 'flat' ? definition.fields : (systemModule?.fields ?? []);
  const texture = readFieldValue(system, SYSTEM_TEXTURE_FIELD);
  const shader = readFieldValue(system, 'shader');
  const textureLine = system.find((field) => field.name.toLowerCase() === SYSTEM_TEXTURE_FIELD)?.line;
  const textureField: EffectFieldPlace | undefined =
    isEditable && systemModule ? { block: systemModule.line, field: 'ParticleName', ...(textureLine === undefined ? {} : { line: textureLine }) } : undefined;

  return { ...base, isEditable, ports, ...(texture ? { texture } : {}), ...(textureField ? { textureField } : {}), ...(shader ? { shader } : {}) };
};

const describeNuggetRow = (fields: readonly EffectField[], port: EffectPort | undefined): string | undefined =>
  port?.name ?? fields.find((field) => field.references.length)?.references[0].name ?? fields.find((field) => field.value && field.descriptor.kind === 'name')?.value;

const buildListNode = (definition: EffectDefinition, base: EffectNode, stubs: Map<string, StubReason>): EffectNode => {
  const rows: EffectNodeRow[] = definition.nuggets.map((nugget, nuggetIndex) => {
    const port = nugget.fields.map((field) => toPort(definition, nugget.line, field, true, stubs)).find((each) => each !== undefined);
    const detail = describeNuggetRow(nugget.fields, port);

    return { keyword: nugget.keyword, ...(detail ? { detail } : {}), block: nugget.line, nuggetIndex, ...(port ? { port } : {}) };
  });

  for (const field of definition.fields) {
    const port = field.value !== undefined ? toPort(definition, definition.source.startLine, field, true, stubs) : undefined;

    if (port) {
      const bone = field.value?.trim().split(/\s+/)[0];

      rows.push({ keyword: field.name, ...(bone ? { detail: bone } : {}), port });
    }
  }
  return { ...base, rows };
};

export const buildEffectNodes = (effect: ComposedEffect): EffectNodes => {
  const stubs = new Map<string, StubReason>();
  const nodes: EffectNode[] = effect.definitions.map((definition) => {
    const base: EffectNode = {
      id: definition.id,
      kind: definition.kind,
      label: definition.name,
      definition: definition.id,
      isReadOnly: definition.source.isReadOnly,
      isEditable: true,
      rows: [],
      ports: [],
    };

    return definition.kind === 'fxList' ? buildListNode(definition, base, stubs) : buildSystemNode(definition, base, stubs);
  });
  const known = new Set(nodes.map((node) => node.id));
  const wires: EffectNodeWire[] = [];
  const ports = nodes.flatMap((node) => [...node.rows.flatMap((row) => row.port ?? []), ...node.ports]);

  for (const port of ports) {
    if (!port.target || !port.name) {
      continue;
    }
    const stub = stubs.get(port.target);

    if (!known.has(port.target)) {
      known.add(port.target);
      nodes.push({
        id: port.target,
        kind: stub ? 'stub' : port.references === 'audioEvent' ? 'sound' : 'texture',
        label: port.name,
        isReadOnly: false,
        isEditable: false,
        rows: [],
        ports: [],
        ...(stub ? { stub: { references: port.references, reason: stub } } : {}),
      });
    }
    wires.push({ id: port.id, from: port.definition, to: port.target, isMissing: stub === 'missing' });
  }
  return { root: effect.root, nodes, wires };
};

export const getNodeSelection = ({ nodes, wires }: EffectNodes, id: string): Selection | undefined => {
  const node = nodes.find((each) => each.id === id);

  if (node?.definition) {
    return { definition: node.definition };
  }

  const wire = wires.find((each) => each.to === id);
  const from = wire && nodes.find((each) => each.id === wire.from);
  const row = from?.rows.find((each) => each.port?.id === wire!.id);
  const port = row?.port ?? from?.ports.find((each) => each.id === wire!.id);

  if (!from?.definition || !port) {
    return undefined;
  }

  const block = row ? row.block : from.isEditable ? port.place.block : undefined;

  return { definition: from.definition, ...(block === undefined ? {} : { block }) };
};

export const findSelectedNode = ({ nodes }: EffectNodes, selection: Selection | undefined): string | undefined =>
  selection && nodes.some((node) => node.id === selection.definition) ? selection.definition : undefined;
