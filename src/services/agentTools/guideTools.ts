import { defineAgentTool } from './agentTool';
import { l10n } from '../../core/l10n';

export const KIT_SKILLS: readonly string[] = [
  'bigfs-modding',
  'sage-ini',
  'new-unit',
  'upgrades-and-abilities',
  'strings',
  'art-hookup',
  'fx-and-audio',
  'maps',
  'ui-wnd-apt',
  'package-and-test',
  'debug-mod',
];

export const KIT_REFERENCES: Readonly<Record<string, readonly string[]>> = {
  'ui-wnd-apt': ['apt-format', 'apt-recipes', 'wnd-format', 'wnd-recipes'],
};

export const GUIDE_ALIASES: Readonly<Record<string, string>> = {
  'data-structure': 'bigfs-modding',
  'new-unit-or-hero': 'new-unit',
  'upgrade-and-button': 'upgrades-and-abilities',
  'add-string': 'strings',
  'replace-texture-or-model': 'art-hookup',
  'add-sound': 'fx-and-audio',
  'package-and-launch': 'package-and-test',
};

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n(\r?\n)*/;

const readSummary = (text: string): string => {
  const description = FRONTMATTER.exec(text)?.[1].match(/^description:\s*(.*)$/m)?.[1] ?? '';

  return description.split(/(?<=\.)\s/)[0];
};

const getGuide = defineAgentTool<{ topic?: string; reference?: string }>({
  name: 'bigfs_getGuide',
  displayName: 'Get Modding Guide',
  toolReferenceName: 'bigfsGetGuide',
  userDescription: 'Reads a short guide to modding BFME with bigFS, or lists the guides.',
  modelDescription:
    'Reads one of the skills bigFS ships for modding BFME, BFME II and ROTWK, for agents that do not load skills themselves: bigfs-modding (how bigFS reads a mod, the tool order and the rules; read first), sage-ini, new-unit, upgrades-and-abilities, strings, art-hookup, fx-and-audio, maps, ui-wnd-apt, package-and-test and debug-mod. ' +
    'Each step names the bigfs tool or the bigFS command to use. Without topic, lists the skills with one line each. The older guide topics still work. ' +
    'reference reads one of a skill\'s reference files, the detail it names: ui-wnd-apt has apt-format, apt-recipes, wnd-format and wnd-recipes.',
  tags: ['bigfs', 'read'],
  inputSchema: {
    type: 'object',
    properties: {
      topic: { type: 'string', description: 'The skill to read', enum: [...KIT_SKILLS, ...Object.keys(GUIDE_ALIASES)] },
      reference: { type: 'string', description: 'A reference file of the skill, by name, e.g. apt-format for topic ui-wnd-apt.', enum: [...new Set(Object.values(KIT_REFERENCES).flat())] },
    },
    additionalProperties: false,
  },
  isReadOnly: true,
  narrowHint: '',
  describeInvocation: ({ topic }) => (topic ? l10n.t('Reading the {0} guide', topic) : l10n.t('Listing the modding guides')),
  run: async ({ topic, reference }, context) => {
    if (reference) {
      const skill = topic && (GUIDE_ALIASES[topic] ?? topic);
      const text = skill && KIT_REFERENCES[skill]?.includes(reference) ? await context.readGuide(skill, reference) : undefined;

      if (text) {
        return text.replace(FRONTMATTER, '');
      }
      return `No reference "${reference}"${topic ? ` in ${topic}` : '; give the topic it belongs to'}. References: ${Object.entries(KIT_REFERENCES)
        .map(([name, files]) => `${name}: ${files.join(', ')}`)
        .join('; ')}.`;
    }
    if (topic) {
      const text = await context.readGuide(GUIDE_ALIASES[topic] ?? topic);

      if (text) {
        return text.replace(FRONTMATTER, '');
      }
    }
    const summaries = await Promise.all(KIT_SKILLS.map(async (name) => `- ${name}: ${readSummary((await context.readGuide(name)) ?? '')}`));
    const list = ['Modding skills (call bigfs_getGuide with a topic):', ...summaries].join('\n');

    return topic ? `The ${topic} guide could not be read.\n${list}` : list;
  },
});

export const GUIDE_TOOLS = [getGuide];
