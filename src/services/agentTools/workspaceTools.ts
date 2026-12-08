import { orderLayers } from '../../game/install/installLayers';
import { l10n } from '../../core/l10n';
import type { ArchiveSource } from '../archives/archiveSource';
import { defineAgentTool } from './agentTool';
import { formatStack } from './resolveToolFolder';

const COUNTED_KINDS = [
  'Object',
  'Weapon',
  'Armor',
  'Locomotor',
  'CommandButton',
  'CommandSet',
  'Upgrade',
  'Science',
  'SpecialPower',
  'FXList',
  'ParticleSystem',
  'AudioEvent',
  'MappedImage',
  'PlayerTemplate',
];

const describeKind = (source: ArchiveSource): string =>
  source.kind === 'mod'
    ? `mod${source.game ? ` for ${source.game}` : ''}`
    : `${source.kind === 'rotwk' ? 'ROTWK' : 'BFME II'} install${source.base ? ', base game' : ''}`;

const describeWorkspace = defineAgentTool<Record<string, never>>({
  name: 'bigfs_describeWorkspace',
  displayName: 'Describe Modding Workspace',
  toolReferenceName: 'bigfsDescribeWorkspace',
  userDescription: 'Describes the open mod and game folders, their load orders and what the INI index holds.',
  modelDescription:
    'Start here when working on a BFME, BFME II or ROTWK mod. Describes the workspace as bigFS sees it: every folder (mod or game install, and which game), each folder\'s load order (the mod first, then the game it extends; the first copy of a file or definition wins), the game language, the INI grammar in use, the places the writing tools write into, whether the INI index is ready, and how many definitions of the common kinds it holds. ' +
    'Other bigfs tools take a folder input naming one of these folders. Call bigfs_getGuide for how-to guides.',
  tags: ['bigfs', 'read'],
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  isReadOnly: true,
  narrowHint: '',
  describeInvocation: () => l10n.t('Describing the modding workspace'),
  run: async (_input, context) => {
    const sources = context.getSources();

    if (!sources.length) {
      return 'No folder is open. Open a mod folder (and the game install, unless bigFS finds it) as workspace folders.';
    }

    const schema = await context.getSchema();
    const [highest] = orderLayers(sources.filter((source) => !source.external));
    const lines = [`Folders (${sources.length}), highest layer first in each load order:`];

    for (const source of orderLayers(sources)) {
      lines.push(
        `- ${source.label}: ${describeKind(source)}${source.external ? ', outside the workspace (from the settings or registry)' : ''}${source === highest ? ' (the default folder of every tool)' : ''}`,
        `  path: ${source.baseUri.fsPath}`,
        `  load order: ${formatStack(context.getStack(source.baseUri))}`,
      );
    }
    const targets = context.listWriteTargets();
    const kept = targets.find(({ isKept }) => isKept);

    lines.push(
      `INI grammar: ${schema.game}`,
      `Game language: ${context.getLanguage() ?? 'none chosen (loose string tables only)'}`,
      targets.length
        ? `Places the writing tools write into: ${targets.map(({ label }) => label).join(', ')}${kept ? `; kept: ${kept.label}` : ''} (bigfs_writeTargets)`
        : 'Places the writing tools write into: none (open a mod folder to write into)',
    );

    if (!context.isIndexReady()) {
      lines.push('INI index: still building; definition counts follow once it is ready, and lookups wait for it.');
      return lines.join('\n');
    }
    lines.push(
      'INI index: ready. Distinct names across every folder:',
      `  ${COUNTED_KINDS.map((kind) => `${kind} ${context.index.countDefinitions(kind)}`).join(', ')}`,
      `  string records in the chosen language: ${context.index.listStrings().length}`,
    );
    return lines.join('\n');
  },
});

export const WORKSPACE_TOOLS = [describeWorkspace];
