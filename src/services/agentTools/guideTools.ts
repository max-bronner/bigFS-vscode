import { defineAgentTool } from './agentTool';
import { l10n } from '../../core/l10n';

export const AGENT_GUIDES: readonly { topic: string; summary: string }[] = [
  { topic: 'data-structure', summary: 'How the game data is put together: archives and load order, INI kinds, how an object is composed, strings, art and audio. Read first.' },
  { topic: 'new-unit-or-hero', summary: 'Add a new unit, hero or building to a mod, with its build button and name.' },
  { topic: 'upgrade-and-button', summary: 'Add an upgrade, the button that buys it, and what it changes on an object.' },
  { topic: 'add-string', summary: 'Add or change the text players see: labels, string tables, languages.' },
  { topic: 'replace-texture-or-model', summary: 'Replace or add a texture or W3D model and point an object at it.' },
  { topic: 'add-sound', summary: 'Add a sound and the audio event an object plays it through.' },
  { topic: 'package-and-launch', summary: 'Check a mod, pack it into a .big archive and start the game with it.' },
];

const getGuide = defineAgentTool<{ topic?: string }>({
  name: 'bigfs_getGuide',
  displayName: 'Get Modding Guide',
  toolReferenceName: 'bigfsGetGuide',
  userDescription: 'Reads a short guide to modding BFME with bigFS, or lists the guides.',
  modelDescription:
    'Reads a short guide, shipped with bigFS, to a modding task for BFME, BFME II and ROTWK: how the data is structured, and step lists for adding a unit or hero, an upgrade and its button, game text, a texture or model, a sound, and packaging a mod. ' +
    'Each step names the bigfs tool or the bigFS command to use. Without topic, lists the guides with one line each. Read data-structure before a first change.',
  tags: ['bigfs', 'read'],
  inputSchema: {
    type: 'object',
    properties: {
      topic: { type: 'string', description: 'The guide to read', enum: AGENT_GUIDES.map(({ topic }) => topic) },
    },
    additionalProperties: false,
  },
  isReadOnly: true,
  narrowHint: '',
  describeInvocation: ({ topic }) => (topic ? l10n.t('Reading the {0} guide', topic) : l10n.t('Listing the modding guides')),
  run: async ({ topic }, context) => {
    const list = [
      'Modding guides (call bigfs_getGuide with a topic):',
      ...AGENT_GUIDES.map((guide) => `- ${guide.topic}: ${guide.summary}`),
    ].join('\n');

    if (!topic) {
      return list;
    }
    return (await context.readGuide(topic)) ?? `The ${topic} guide could not be read.\n${list}`;
  },
});

export const GUIDE_TOOLS = [getGuide];
