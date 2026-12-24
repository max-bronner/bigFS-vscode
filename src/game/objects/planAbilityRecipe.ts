import type { FileEdit } from '../../core/fileEdits';
import { findFileEditConflict } from '../../core/fileEdits';
import type { LineEdit } from '../../core/lineEdit';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';
import { formatStrRecord } from '../../formats/str/sageStringRecords';
import { planAppend } from '../../core/lineEdit';
import type { CommandSetButton } from './objectFacts';
import type { ObjectGraph } from './objectGraph';
import { COPY_NAME_PATTERN, planDefinitionCopy } from './planDefinitionCopy';
import type { CopiedDefinition, CopyTarget, RewiredFile } from './planDefinitionCopy';

export type CommandSetSlot =
  | { kind: 'edit'; uri: string; version: number; lines: readonly string[]; startLine: number; endLine: number }
  | {
      kind: 'copy';
      name: string;
      definition: CopiedDefinition;
      target: CopyTarget;
      rewired: RewiredFile[];
    };

export interface AbilityLabels {
  target: CopyTarget;
  text: string;
  description: string;
}

export interface AbilityRecipeRequest {
  name: string;
  module: { uri: string; version: number; edit: LineEdit };
  powerTarget: CopyTarget;
  buttonTarget: CopyTarget;
  commandSet: CommandSetSlot;
  slots: readonly string[];
  isStructure: boolean;
  powerEnum: string;
  buttonImage?: string;
  labels?: AbilityLabels;
  effect?: AbilityRecipeEffect;
}

export type AbilityRecipeEffect = { kind: 'boost'; target: CopyTarget };

export const BOOST = { range: 200, damage: 25, armor: 25, seconds: 20 } as const;

export const findMainFile = (paths: Iterable<string | undefined>): string | undefined => {
  const counts = new Map<string, number>();

  for (const each of paths) {
    if (each !== undefined) {
      counts.set(each, (counts.get(each) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
};

export const readObjectValue = ({ nodes }: ObjectGraph, keyword: string): string | undefined => {
  const seen = new Set<string>();

  for (let node = nodes[0]; node && !seen.has(node.id); ) {
    const row = node.rows.find((each) => !each.isHeader && each.keyword.toLowerCase() === keyword.toLowerCase());

    if (row) {
      return row.value.trim();
    }
    seen.add(node.id);

    const parent = node.rows.find((each) => each.isHeader)?.ports[0]?.target;

    node = nodes.find((each) => each.id === parent)!;
  }
  return undefined;
};

export const isObjectStructure = (graph: ObjectGraph): boolean =>
  (readObjectValue(graph, 'KindOf') ?? '').toUpperCase().split(/\s+/).includes('STRUCTURE');

export const deriveAbilityName = (prefix: string, unit: string, plain: string): string => {
  const word = plain
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((each) => each[0].toUpperCase() + each.slice(1))
    .join('');

  return word && `${prefix}_${unit}${word}`;
};

export const nameAbility = (name: string) => ({
  power: `SpecialAbility${name}`,
  button: `Command_${name}`,
  textLabel: `CONTROLBAR:${name}`,
  descriptionLabel: `CONTROLBAR:ToolTip${name}`,
  modifier: `${name}Boost`,
});

export const pickButtonImage = (buttons: readonly CommandSetButton[], objectImage: string | undefined): string | undefined =>
  buttons.find((button) => button.command === 'SPECIAL_POWER' && button.image)?.image ?? objectImage?.trim().split(/\s+/)[0];

export const describeNewAbility = (name: string, unit: string): string => `${name}: a new ability of ${unit}`;

export const NEXT_STEP = l10n.t('It does nothing yet: give it an effect in Detail.');

export const describeEffect = (effect: AbilityRecipeEffect['kind']): string =>
  effect === 'boost'
    ? l10n.t('Allies within {0} of the unit deal {1}% more damage and have {2}% more armour for {3} s', BOOST.range, BOOST.damage, BOOST.armor, BOOST.seconds)
    : '';

export const describeAddedAbility = (
  name: string,
  unit: string,
  slot: string,
  files: readonly string[],
  hasText: boolean,
  effect?: { kind: AbilityRecipeEffect['kind']; modifier: string },
): { text: string; where: string } => {
  const next = effect ? l10n.t('It boosts nearby allies; change that in Detail.') : NEXT_STEP;
  const notes = [
    !hasText && l10n.t("No string table holds {0}'s text, so add the button's labels to yours.", unit),
    effect && l10n.t('{0}: change that in its frame and in {1}.', describeEffect(effect.kind), effect.modifier),
  ].filter(Boolean);
  const written = l10n.t('{0}: {1}.', formatCount(files.length, l10n.t('file'), l10n.t('files')), files.join(', '));

  return {
    text: hasText
      ? l10n.t('Added {0} as button {1}. {2}', name, slot, next)
      : l10n.t('Added {0} as button {1}. Its button has no text yet. {2}', name, slot, next),
    where: notes.length ? `${written} ${notes.join(' ')}` : written,
  };
};

export const formatStrLines = (records: readonly [label: string, text: string][]): string[] =>
  records.flatMap(([label, text], at) => [...(at ? [''] : []), ...formatStrRecord(label, text, '\n').split('\n').slice(0, -1)]);

export const PALANTIR_SLOTS: readonly string[] = ['1', '2', '3', '4', '5', '6'];

export const PALANTIR_FULL = l10n.t('The palantir shows six abilities and all six are taken: remove or replace one first');

const listFilledSlots = (lines: readonly string[], startLine: number, endLine: number) =>
  new Set(
    lines
      .slice(startLine + 1, endLine)
      .map((line) => /^\s*(\d+)\s*=/.exec(line)?.[1])
      .filter((slot): slot is string => slot !== undefined),
  );

const readInitialVisible = (lines: readonly string[], startLine: number, endLine: number): number | undefined => {
  const written = lines
    .slice(startLine + 1, endLine)
    .map((line) => /^\s*InitialVisible\s*=\s*(\d+)/i.exec(line)?.[1])
    .find((each) => each !== undefined);

  return written === undefined ? undefined : Number(written);
};

const fillSlot = (
  lines: readonly string[],
  startLine: number,
  endLine: number,
  { slots, isStructure }: Pick<AbilityRecipeRequest, 'slots' | 'isStructure'>,
  button: string,
): { line: number; text: string; slot: string } | undefined => {
  const filled = listFilledSlots(lines, startLine, endLine);
  const firstPage = isStructure ? readInitialVisible(lines, startLine, endLine) : undefined;
  const slot = slots.find(
    (each) => PALANTIR_SLOTS.includes(each) && !filled.has(each) && (firstPage === undefined || Number(each) <= firstPage),
  );
  const field = lines.slice(startLine + 1, endLine).find((line) => line.trim());
  const indent = field?.match(/^\s*/)?.[0] || '  ';

  return slot === undefined ? undefined : { line: endLine, text: `${indent}${slot} = ${button}`, slot };
};

export const planBlocks = (target: CopyTarget, block: readonly string[]): FileEdit => {
  if (target.kind === 'append') {
    return { kind: 'edit', uri: target.uri, version: target.version, edit: planAppend(target.lines, block) };
  }

  const lines = [...target.lines];
  const { line, remove, insert } = planAppend(lines, block);

  lines.splice(line, remove, ...insert);
  while (lines.length && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return { kind: 'create', uri: target.uri, lines };
};

export const planAbilityRecipe = (request: AbilityRecipeRequest): { edits: FileEdit[]; slot: string } | string => {
  const { name, module, powerTarget, buttonTarget, powerEnum, isStructure, buttonImage, labels, effect } = request;

  if (!COPY_NAME_PATTERN.test(name)) {
    return l10n.t('{0} cannot be written as a name', name);
  }

  const { power, button, textLabel, descriptionLabel, modifier } = nameAbility(name);
  const [header, ...rest] = module.edit.insert;
  const indent = header.match(/^\s*/)?.[0] ?? '';
  const inner = `${indent}${indent.includes('\t') ? '\t' : '  '}`;
  const edits: FileEdit[] = [
    {
      kind: 'edit',
      uri: module.uri,
      version: module.version,
      edit: {
        ...module.edit,
        insert: [
          header,
          `${inner}SpecialPowerTemplate = ${power}`,
          ...(effect?.kind === 'boost'
            ? [
                `${inner}AttributeModifier = ${modifier}`,
                `${inner}AttributeModifierRange = ${BOOST.range}`,
                `${inner}AttributeModifierAffectsSelf = Yes`,
                `${inner}AttributeModifierAffects = ANY +INFANTRY +CAVALRY`,
              ]
            : []),
          ...rest,
        ],
      },
    },
  ];
  const powerBlock = [`SpecialPower ${power}`, `  Enum = ${powerEnum}`, '  ReloadTime = 30000', 'End'];
  const buttonBlock = [
    `CommandButton ${button}`,
    '  Command = SPECIAL_POWER',
    `  SpecialPower = ${power}`,
    `  TextLabel = ${textLabel}`,
    `  DescriptLabel = ${descriptionLabel}`,
    ...(buttonImage ? [`  ButtonImage = ${buttonImage}`] : []),
    '  ButtonBorderType = ACTION',
    '  InPalantir = Yes',
    ...(isStructure ? ['  Radial = Yes'] : []),
    'End',
  ];

  const blocks: RecipeBlock[] = [
    { target: powerTarget, lines: powerBlock },
    { target: buttonTarget, lines: buttonBlock },
  ];

  if (effect?.kind === 'boost') {
    blocks.push({
      target: effect.target,
      lines: [
        `ModifierList ${modifier}`,
        '  Category = LEADERSHIP',
        `  Modifier = DAMAGE_MULT ${100 + BOOST.damage}%`,
        `  Modifier = ARMOR ${BOOST.armor}%`,
        `  Duration = ${BOOST.seconds * 1000}`,
        'End',
      ],
    });
  }
  if (labels) {
    blocks.push({
      target: labels.target,
      lines: formatStrLines([
        [textLabel, labels.text],
        [descriptionLabel, labels.description],
      ]),
    });
  }

  const written = planRecipeWrites(blocks, request, button);

  if (typeof written === 'string') {
    return written;
  }
  edits.push(...written.edits);
  return findFileEditConflict(edits) ?? { edits, slot: written.slot };
};

export interface RecipeBlock {
  target: CopyTarget;
  lines: readonly string[];
}

export const planRecipeWrites = (
  blocks: readonly RecipeBlock[],
  request: Pick<AbilityRecipeRequest, 'commandSet' | 'slots' | 'isStructure'>,
  button: string,
): { edits: FileEdit[]; slot: string } | string => {
  const { commandSet } = request;
  const appends = new Map<string, { target: CopyTarget; lines: string[] }>();

  for (const { target, lines } of blocks) {
    const held = appends.get(target.uri);

    if (held) {
      held.lines.push('', ...lines);
    } else {
      appends.set(target.uri, { target, lines: [...lines] });
    }
  }

  const { lines, startLine, endLine } = commandSet.kind === 'edit' ? commandSet : commandSet.definition;
  const slot = fillSlot(lines, startLine, endLine, request, button);

  if (!slot) {
    return PALANTIR_FULL;
  }

  const setEdits: FileEdit[] = [];

  if (commandSet.kind === 'edit') {
    setEdits.push({ kind: 'edit', uri: commandSet.uri, version: commandSet.version, edit: { line: slot.line, remove: 0, insert: [slot.text] } });
  } else {
    const filled = [...lines.slice(0, slot.line), slot.text, ...lines.slice(slot.line)];
    const shared = appends.get(commandSet.target.uri);
    const copied = planDefinitionCopy({
      mode: 'copy',
      name: commandSet.name,
      definition: { lines: filled, startLine, endLine: endLine + 1 },
      target: commandSet.target,
      rewired: commandSet.rewired,
      before: shared?.lines,
    });

    if (typeof copied === 'string') {
      return copied;
    }
    appends.delete(commandSet.target.uri);
    setEdits.push(...copied);
  }
  return { edits: [...[...appends.values()].map((each) => planBlocks(each.target, each.lines)), ...setEdits], slot: slot.slot };
};
