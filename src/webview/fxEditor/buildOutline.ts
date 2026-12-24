import type { ComposedEffect, EffectDefinition, EffectField } from '../../game/fx/composedEffect';
import { findEffectDefinition } from '../../game/fx/composedEffect';
import { PARTICLE_MODULE_SLOTS } from '../../game/fx/particleModuleSlots';

export type OutlineRowKind = 'definition' | 'nugget' | 'module' | 'link';

export type OutlineRelation = 'started' | 'nested' | 'slave' | 'attached' | 'event' | 'bone';

export interface OutlineReferencePlace {
  definition: string;
  block: number;
  field: string;
  line: number;
}

export interface OutlineRow {
  key: string;
  kind: OutlineRowKind;
  depth: number;
  label: string;
  detail?: string;
  definition: string;
  block?: number;
  nuggetIndex?: number;
  keyword?: string;
  relation?: OutlineRelation;
  via?: OutlineReferencePlace;
  hasChildren: boolean;
  isReadOnly: boolean;
}

const MAX_OUTLINE_DEPTH = 24;

const RELATIONS: Record<string, OutlineRelation> = {
  name: 'started',
  fx: 'nested',
  slavesystem: 'slave',
  perparticleattachedsystem: 'attached',
  eventfx: 'event',
  particlesysbone: 'bone',
};

const SLOT_LABELS: Record<string, string> = {
  EmissionVelocity: 'Velocity',
  EmissionVolume: 'Volume',
};

export const describeModuleKind = (slot: string, kind: string | undefined): string | undefined => {
  if (!kind || kind.toLowerCase() === `default${slot}`.toLowerCase()) {
    return undefined;
  }

  const trimmed = kind.replace(new RegExp(`${slot}$`, 'i'), '').replace(/Emission(Velocity|Volume)?$/i, '');

  return trimmed || kind;
};

const slotRank = (slot: string) => {
  const rank = PARTICLE_MODULE_SLOTS.findIndex((each) => each.slot.toLowerCase() === slot.toLowerCase());

  return rank < 0 ? PARTICLE_MODULE_SLOTS.length : rank;
};

const listStarted = (definition: EffectDefinition, block: number, fields: readonly EffectField[]) =>
  fields.flatMap((field) =>
    field.references.flatMap((reference) =>
      reference.target
        ? [
            {
              target: reference.target,
              relation: RELATIONS[field.name.toLowerCase()] ?? 'started',
              via: { definition: definition.id, block, field: field.name, line: reference.line },
            },
          ]
        : [],
    ),
  );

const describeNugget = (fields: readonly EffectField[]): string | undefined =>
  fields.find((field) => field.references.length)?.references[0].name ?? fields.find((field) => field.value && field.descriptor.kind === 'name')?.value;

export const buildOutline = (effect: ComposedEffect): OutlineRow[] => {
  const rows: OutlineRow[] = [];
  const shown = new Set<string>();

  const visit = (id: string, depth: number, parentKey: string, relation?: OutlineRelation, via?: OutlineReferencePlace) => {
    const definition = findEffectDefinition(effect, id);

    if (!definition) {
      return;
    }

    const isReadOnly = definition.source.isReadOnly;

    if (shown.has(id) || depth > MAX_OUTLINE_DEPTH) {
      rows.push({
        key: `${parentKey}>${id}`,
        kind: 'link',
        depth,
        label: definition.name,
        definition: id,
        relation,
        via,
        hasChildren: false,
        isReadOnly,
      });
      return;
    }
    shown.add(id);

    const own: OutlineRow = { key: id, kind: 'definition', depth, label: definition.name, definition: id, relation, via, hasChildren: false, isReadOnly };

    rows.push(own);

    const before = rows.length;

    if (definition.kind === 'fxList') {
      definition.nuggets.forEach((nugget, nuggetIndex) => {
        const key = `${id}@${nugget.line}`;
        const delay = nugget.fields.find((field) => field.name.toLowerCase() === 'initialdelay' && field.value !== undefined)?.value;
        const started = listStarted(definition, nugget.line, nugget.fields);
        const named = started.length ? undefined : describeNugget(nugget.fields);
        const row: OutlineRow = {
          key,
          kind: 'nugget',
          depth: depth + 1,
          label: named ? `${nugget.keyword} ${named}` : nugget.keyword,
          ...(delay ? { detail: `${delay} ms` } : {}),
          definition: id,
          block: nugget.line,
          nuggetIndex,
          keyword: nugget.keyword,
          hasChildren: started.length > 0,
          isReadOnly,
        };

        rows.push(row);
        started.forEach((each) => visit(each.target, depth + 2, key, each.relation, each.via));
      });
      listStarted(definition, definition.source.startLine, definition.fields).forEach((each) => visit(each.target, depth + 1, id, each.relation, each.via));
    } else {
      const modules = [...definition.modules].sort((a, b) => slotRank(a.slot) - slotRank(b.slot) || a.line - b.line);

      for (const module of modules) {
        rows.push({
          key: `${id}@${module.line}`,
          kind: 'module',
          depth: depth + 1,
          label: SLOT_LABELS[module.slot] ?? module.slot,
          ...(describeModuleKind(module.slot, module.kind) ? { detail: describeModuleKind(module.slot, module.kind) } : {}),
          definition: id,
          block: module.line,
          keyword: module.slot,
          hasChildren: false,
          isReadOnly,
        });
      }

      const started = [
        ...listStarted(definition, definition.source.startLine, definition.fields),
        ...modules.flatMap((module) => listStarted(definition, module.line, module.fields)),
      ];

      started.forEach((each) => visit(each.target, depth + 1, id, each.relation, each.via));
    }
    own.hasChildren = rows.length > before;
  };

  visit(effect.root, 0, '');
  return rows;
};

export const listShownRows = (rows: readonly OutlineRow[], folded: ReadonlySet<string>): OutlineRow[] => {
  const shown: OutlineRow[] = [];
  let hiddenBelow: number | undefined;

  for (const row of rows) {
    if (hiddenBelow !== undefined && row.depth > hiddenBelow) {
      continue;
    }
    hiddenBelow = undefined;
    shown.push(row);
    if (row.hasChildren && folded.has(row.key)) {
      hiddenBelow = row.depth;
    }
  }
  return shown;
};
