import type { FileEdit } from '../../core/fileEdits';
import { findFileEditConflict } from '../../core/fileEdits';
import type { LineEdit } from '../../core/lineEdit';
import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';
import type { CommandSetButton } from './objectFacts';
import { COPY_NAME_PATTERN } from './planDefinitionCopy';
import type { CopyTarget } from './planDefinitionCopy';
import { formatStrLines, pickButtonImage, planRecipeWrites } from './planAbilityRecipe';
import { writeDefinitionTemplate } from './definitionTemplates';
import type { CommandSetSlot, RecipeBlock } from './planAbilityRecipe';

export type UpgradeType = 'OBJECT' | 'PLAYER';

export interface UpgradeRecipeAnswers {
  name?: string;
  type?: UpgradeType;
  cost?: number;
  time?: number;
  module?: string;
  neededUpgrade?: string;
}

export const UPGRADE_RECIPE_DEFAULTS = { type: 'OBJECT', cost: 100, time: 10 } as const;

export const UPGRADE_MODULES: Readonly<Record<string, readonly string[]>> = {
  WeaponSetUpgrade: [],
  ArmorUpgrade: ['ArmorSetFlag = PLAYER_UPGRADE'],
  AttributeModifierUpgrade: [],
  SubObjectsUpgrade: [],
  ModelConditionUpgrade: [],
  LocomotorSetUpgrade: [],
  ObjectCreationUpgrade: [],
  StatusBitsUpgrade: [],
  CommandSetUpgrade: [],
  UnpauseSpecialPowerUpgrade: [],
};

export const nameUpgrade = (name: string) => ({
  upgrade: `Upgrade_${name}`,
  button: `Command_Upgrade_${name}`,
  displayLabel: `UPGRADE:${name}`,
  textLabel: `CONTROLBAR:Upgrade_${name}`,
  descriptionLabel: `CONTROLBAR:ToolTipUpgrade_${name}`,
});

export interface UpgradeLabels {
  target: CopyTarget;
  text: string;
  description: string;
}

export interface UpgradeRecipeRequest {
  name: string;
  type: UpgradeType;
  cost: number;
  time: number;
  module?: { uri: string; version: number; edit: LineEdit; type: string };
  upgradeTarget: CopyTarget;
  buttonTarget: CopyTarget;
  commandSet: CommandSetSlot;
  slots: readonly string[];
  isStructure: boolean;
  buttonImage?: string;
  labels?: UpgradeLabels;
  neededUpgrade?: string;
}

export const pickUpgradeImage = (buttons: readonly CommandSetButton[], objectImage: string | undefined): string | undefined =>
  buttons.find((button) => /_UPGRADE$/.test(button.command) && button.image)?.image ?? pickButtonImage(buttons, objectImage);

export const describeNewUpgrade = (name: string, unit: string): string => `${name}: a new upgrade of ${unit}`;

export const describeAddedUpgrade = (
  name: string,
  slot: string,
  files: readonly string[],
  hasText: boolean,
  module: string | undefined,
): { text: string; where: string } => {
  const next = module ? l10n.t('Set what {0} changes in Detail.', module) : l10n.t('Nothing reacts to it yet: add an upgrade module in Detail.');
  const written = l10n.t('{0}: {1}.', formatCount(files.length, l10n.t('file'), l10n.t('files')), files.join(', '));

  return {
    text: hasText
      ? l10n.t('Added {0} as button {1}. {2}', name, slot, next)
      : l10n.t('Added {0} as button {1}. Its button has no text yet. {2}', name, slot, next),
    where: hasText ? written : `${written} ${l10n.t('No string table holds the text of this object, so add the labels to yours.')}`,
  };
};

const fillTemplate = (lines: readonly string[], values: Readonly<Record<string, string>>): string[] =>
  lines.map((line) => {
    const field = /^(\s*)(\w+)\s*=/.exec(line);

    return field && Object.hasOwn(values, field[2]) ? `${field[1]}${field[2]} = ${values[field[2]]}` : line;
  });

export const planUpgradeRecipe = (request: UpgradeRecipeRequest): { edits: FileEdit[]; slot: string } | string => {
  const { name, type, cost, time, module, upgradeTarget, buttonTarget, isStructure, buttonImage, labels, neededUpgrade } = request;

  if (!COPY_NAME_PATTERN.test(name)) {
    return l10n.t('{0} cannot be written as a name', name);
  }
  if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(time) || time < 0) {
    return l10n.t('The cost and the time are numbers of zero or more');
  }
  if (neededUpgrade !== undefined && !COPY_NAME_PATTERN.test(neededUpgrade)) {
    return l10n.t('{0} cannot be written as a name', neededUpgrade);
  }

  const { upgrade, button, displayLabel, textLabel, descriptionLabel } = nameUpgrade(name);
  const edits: FileEdit[] = [];

  if (module) {
    const [header, ...rest] = module.edit.insert;
    const indent = header.match(/^\s*/)?.[0] ?? '';
    const inner = `${indent}${indent.includes('\t') ? '\t' : '  '}`;

    edits.push({
      kind: 'edit',
      uri: module.uri,
      version: module.version,
      edit: {
        ...module.edit,
        insert: [header, `${inner}TriggeredBy = ${upgrade}`, ...(UPGRADE_MODULES[module.type] ?? []).map((field) => `${inner}${field}`), ...rest],
      },
    });
  }

  const blocks: RecipeBlock[] = [
    {
      target: upgradeTarget,
      lines: fillTemplate(writeDefinitionTemplate('Upgrade', upgrade), { DisplayName: displayLabel, Type: type, BuildCost: String(cost), BuildTime: String(time) }),
    },
    {
      target: buttonTarget,
      lines: [
        `CommandButton ${button}`,
        `  Command = ${type === 'PLAYER' ? 'PLAYER_UPGRADE' : 'OBJECT_UPGRADE'}`,
        `  Options = ${neededUpgrade ? 'NEED_UPGRADE CANCELABLE' : 'CANCELABLE'}`,
        `  Upgrade = ${upgrade}`,
        ...(neededUpgrade ? [`  NeededUpgrade = ${neededUpgrade}`] : []),
        `  TextLabel = ${textLabel}`,
        `  DescriptLabel = ${descriptionLabel}`,
        ...(buttonImage ? [`  ButtonImage = ${buttonImage}`] : []),
        '  ButtonBorderType = UPGRADE',
        '  InPalantir = Yes',
        ...(isStructure ? ['  Radial = Yes'] : []),
        'End',
      ],
    },
  ];

  if (labels) {
    blocks.push({
      target: labels.target,
      lines: formatStrLines([
        [displayLabel, labels.text],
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
