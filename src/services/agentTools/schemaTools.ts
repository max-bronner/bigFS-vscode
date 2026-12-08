import { l10n } from '../../core/l10n';
import { ROOT_CONTEXT } from '../../formats/ini/sageIniSchema';
import { OBJECT_NAMESPACE } from '../../formats/ini/sageReferenceFields';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { defineAgentTool } from './agentTool';

const ENUM_CAP = 30;
const FIELD_ENUM_CAP = 400;
const MODULE_SEARCH_LIMIT = 2_000;

interface GrammarPlace {
  context: string;
  path: string;
}

const formatField = (schema: SageIniSchema, field: string, cap: number): string => {
  const engine = schema.getEngineField(field);
  const values = schema.getEnumValues(field);
  const parts = [`${field}: ${engine?.type ?? 'type unknown'}`];

  if (engine && !engine.used) {
    parts.push('(no engine table reads it any more)');
  }
  if (values.length) {
    parts.push(
      `[${values.length} values: ${values.slice(0, cap).join(', ')}${values.length > cap ? `, … ${values.length - cap} more (ask with field="${field}")` : ''}]`,
    );
  }
  return parts.join(' ');
};

const findModule = (schema: SageIniSchema, module: string, start: GrammarPlace): GrammarPlace | undefined => {
  const wanted = module.toLowerCase();
  const queue = [start];
  const seen = new Set<string>([start.context]);

  for (let visited = 0; queue.length && visited < MODULE_SEARCH_LIMIT; visited++) {
    const place = queue.shift()!;

    const keywords = [...schema.getContextKeywords(place.context)].sort(
      (a, b) => Number(b.name === OBJECT_NAMESPACE) - Number(a.name === OBJECT_NAMESPACE),
    );

    for (const { name, kind } of keywords) {
      if (kind !== 'block') {
        continue;
      }
      if (schema.isModuleSlot(name)) {
        const type = schema.getSlotTypes(name).find((each) => each.toLowerCase() === wanted);
        const resolved = type ? schema.resolve(place.context, name, [type, 'ModuleTag_01']) : undefined;

        if (resolved?.childContext) {
          return { context: resolved.childContext, path: `${place.path} > ${name} = ${type}` };
        }
        continue;
      }

      const child = schema.resolve(place.context, name, [])?.childContext;

      if (child && !seen.has(child)) {
        seen.add(child);
        queue.push({ context: child, path: place.path ? `${place.path} > ${name}` : name });
      }
    }
  }
  return undefined;
};

const walkBlockPath = (schema: SageIniSchema, path: string): GrammarPlace | string => {
  let place: GrammarPlace = { context: ROOT_CONTEXT, path: '' };

  for (const step of path.split(/\s*[>/]\s*/).filter(Boolean)) {
    const [keyword, value] = step.split(/\s*=\s*/);
    const resolved = schema.resolve(place.context, keyword, value ? [value, 'ModuleTag_01'] : []);

    if (!resolved || resolved.kind !== 'block' || !resolved.childContext) {
      const where = place.path || 'file scope';

      return schema.isModuleSlot(keyword) && !value
        ? `${keyword} is a module slot: give module (one of ${schema.getSlotTypes(keyword).length} types; slot="${keyword}" lists them).`
        : `${keyword} does not open a block inside ${where}. Call bigfs_describeSchema with block="${place.path}" to see what does.`;
    }
    place = { context: resolved.childContext, path: place.path ? `${place.path} > ${step}` : step };
  }
  return place;
};

const describeContext = (schema: SageIniSchema, place: GrammarPlace): string[] => {
  const keywords = schema.getContextKeywords(place.context);
  const blocks = keywords.filter(({ kind }) => kind === 'block');
  const fields = keywords.filter(({ kind }) => kind === 'field');
  const lines = [`Inside ${place.path} (lines are "Field = value"; blocks open with their keyword and close with End):`];

  if (blocks.length) {
    lines.push(
      `Blocks (${blocks.length}):`,
      ...blocks.map(({ name }) =>
        schema.isModuleSlot(name)
          ? `  ${name} = <module type> <tag>  (module slot, ${schema.getSlotTypes(name).length} types: slot="${name}")`
          : `  ${name}`,
      ),
    );
  }
  lines.push(`Fields (${fields.length}), engine type by field name:`, ...fields.map(({ name }) => `  ${formatField(schema, name, ENUM_CAP)}`));
  return lines;
};

const describeSchema = defineAgentTool<{ block?: string; module?: string; slot?: string; field?: string }>({
  name: 'bigfs_describeSchema',
  displayName: 'Describe INI Grammar',
  toolReferenceName: 'bigfsDescribeSchema',
  userDescription: 'Lists the legal INI blocks, fields, module types and value types.',
  modelDescription:
    'Describes the SAGE INI grammar bigFS checks against (taken from the engine\'s parse tables): which blocks may be written at file scope, which fields and child blocks a block or module takes with each field\'s engine type and its enum or flag values, and which module types a slot such as Behavior, Body or Draw accepts. ' +
    'It holds names and types only, never what a field does or which value is sensible: read an existing definition with bigfs_readDefinition for that. ' +
    'No input lists the file-scope blocks. block takes a path ("Object", "Object > ArmorSet", "Object > Draw = W3DScriptedModelDraw"); module finds a module type wherever a slot takes it ("AutoHealBehavior"); slot lists a slot\'s module types; field gives one field\'s type and every value.',
  tags: ['bigfs', 'sage-ini', 'read'],
  inputSchema: {
    type: 'object',
    properties: {
      block: { type: 'string', description: 'Block path from file scope, steps joined by ">": "Object", "Object > ArmorSet", "Weapon".', maxLength: 300 },
      module: { type: 'string', description: 'Module type to describe, e.g. "AutoHealBehavior" or "ActiveBody"; searched below block when block is given.', maxLength: 200 },
      slot: { type: 'string', description: 'Module slot whose accepted module types to list: "Behavior", "Body", "Draw", ...', maxLength: 100 },
      field: { type: 'string', description: 'Field whose engine type and full list of values to give, e.g. "KindOf".', maxLength: 200 },
    },
    additionalProperties: false,
  },
  isReadOnly: true,
  narrowHint: 'Ask for one field with field, or a nested block with a longer block path.',
  describeInvocation: ({ block, module, slot, field }) => {
    const asked = [block, module, slot, field].filter(Boolean).join(' ');

    return asked ? l10n.t('Looking up the INI grammar of {0}', asked) : l10n.t('Looking up the INI grammar');
  },
  run: async ({ block, module, slot, field }, context) => {
    const schema = await context.getSchema();
    const lines = [`INI grammar of ${schema.game} (names and types only, not meanings)`];

    if (slot) {
      const types = schema.getSlotTypes(slot);

      lines.push(
        types.length
          ? `${slot} takes ${types.length} module types, written "${slot} = <type> <tag>": ${types.join(', ')}`
          : `${slot} is not a module slot. Slots include Behavior, Body, Draw, ClientUpdate.`,
      );
    }

    let place: GrammarPlace | undefined;

    if (block) {
      const walked = walkBlockPath(schema, block);

      if (typeof walked === 'string') {
        return [...lines, walked].join('\n');
      }
      place = walked;
    }
    if (module) {
      const found = findModule(schema, module, place ?? { context: ROOT_CONTEXT, path: '' });

      if (!found) {
        return [...lines, `No slot${place ? ` below ${place.path}` : ''} takes a module type "${module}". slot="Behavior" lists the behaviour modules.`].join('\n');
      }
      place = found;
    }

    if (field) {
      if (place) {
        const isLegal = schema
          .getContextKeywords(place.context)
          .some(({ name }) => name.toLowerCase() === field.toLowerCase());

        lines.push(isLegal ? `${field} is legal inside ${place.path}.` : `${field} is not legal inside ${place.path}.`);
      }
      lines.push(schema.getEngineField(field) || schema.getEnumValues(field).length ? formatField(schema, field, FIELD_ENUM_CAP) : `The grammar knows no field named "${field}".`);
      return lines.join('\n');
    }
    if (place) {
      return [...lines, ...describeContext(schema, place)].join('\n');
    }
    if (slot) {
      return lines.join('\n');
    }

    const roots = schema.getContextKeywords(ROOT_CONTEXT);

    return [
      ...lines,
      `${roots.length} keywords may open a definition at file scope ("<Keyword> <Name>" ... End). Give block to see what one holds:`,
      roots.map(({ name }) => name).join(', '),
    ].join('\n');
  },
});

export const SCHEMA_TOOLS = [describeSchema];
