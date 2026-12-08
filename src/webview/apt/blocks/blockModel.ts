import type {
  ButtonRecord,
  Character,
  FrameItem,
} from '../../../formats/apt/aptMovie';
import { PLACE_FLAGS } from '../../../formats/apt/aptMovie';
import { CLIP_EVENTS, formatBitNames } from '../scriptSites';
import { l10n } from '../../../core/l10n';

export type BlockKind =
  | 'movie'
  | 'shape'
  | 'editText'
  | 'font'
  | 'button'
  | 'sprite'
  | 'image'
  | 'morph'
  | 'text'
  | 'import'
  | 'frame'
  | 'placement'
  | 'frameLabel'
  | 'removeObject'
  | 'background'
  | 'initAction'
  | 'script'
  | 'buttonRecord'
  | 'buttonAction'
  | 'textRun'
  | 'export'
  | 'constant'
  | 'timeline'
  | 'instance';

export const BLOCK_ICONS: Record<BlockKind, string> = {
  movie: '🎬',
  shape: '⬠',
  editText: 'T',
  font: 'Aa',
  button: '▣',
  sprite: '❖',
  image: '▨',
  morph: '⇄',
  text: '¶',
  import: '⇩',
  frame: '▮',
  placement: '⊕',
  frameLabel: '⚑',
  removeObject: '⊖',
  background: '◐',
  initAction: '⚙',
  script: '{ }',
  buttonRecord: '◧',
  buttonAction: '⚡',
  textRun: 'Tr',
  export: '⇧',
  constant: '#',
  timeline: '▤',
  instance: '◎',
};

export type AddSpot = 'movie' | 'frame' | 'button' | 'text';

export interface AddChoice {
  id: string;
  label: string;
  icon: string;
}

const CHOICES: Record<AddSpot, AddChoice[]> = {
  movie: [
    { id: 'editText', label: l10n.t('Text field'), icon: BLOCK_ICONS.editText },
    { id: 'sprite', label: l10n.t('Sprite'), icon: BLOCK_ICONS.sprite },
    { id: 'shape', label: l10n.t('Shape'), icon: BLOCK_ICONS.shape },
    { id: 'image', label: l10n.t('Image'), icon: BLOCK_ICONS.image },
    { id: 'button', label: l10n.t('Button'), icon: BLOCK_ICONS.button },
    { id: 'export', label: l10n.t({ message: 'Export', comment: 'an APT export' }), icon: BLOCK_ICONS.export },
    { id: 'import', label: l10n.t({ message: 'Import', comment: 'an APT import' }), icon: BLOCK_ICONS.import },
  ],
  frame: [
    { id: 'placement', label: l10n.t('Placement'), icon: BLOCK_ICONS.placement },
    { id: 'frameLabel', label: l10n.t('Frame label'), icon: BLOCK_ICONS.frameLabel },
    { id: 'background', label: l10n.t('Background'), icon: BLOCK_ICONS.background },
    { id: 'script', label: l10n.t('Frame script'), icon: BLOCK_ICONS.script },
  ],
  button: [
    {
      id: 'buttonRecord',
      label: l10n.t('State record'),
      icon: BLOCK_ICONS.buttonRecord,
    },
    { id: 'script', label: l10n.t('Button script'), icon: BLOCK_ICONS.script },
  ],
  text: [{ id: 'textRun', label: l10n.t('Text run'), icon: BLOCK_ICONS.textRun }],
};

export const addChoices = (spot: AddSpot): AddChoice[] => CHOICES[spot];

export const kindOfCharacter = (character: Character): BlockKind =>
  character.type === 'placeholder'
    ? 'import'
    : character.type === 'unknown'
      ? 'shape'
      : character.type;

export const getItemTitle = (item: FrameItem): string => {
  switch (item.type) {
    case 'placeObject':
      return l10n.t('Place @{0}', item.depth);
    case 'frameLabel':
      return l10n.t('Frame label');
    case 'removeObject':
      return l10n.t('Remove @{0}', item.depth);
    case 'backgroundColor':
      return l10n.t('Background');
    case 'action':
      return l10n.t('Frame script');
    case 'initAction':
      return l10n.t('Init action #{0}', item.sprite);
    default:
      return l10n.t('Item type {0}', item.itemType);
  }
};

export const getItemKind = (item: FrameItem): BlockKind => {
  switch (item.type) {
    case 'placeObject':
      return 'placement';
    case 'frameLabel':
      return 'frameLabel';
    case 'removeObject':
      return 'removeObject';
    case 'backgroundColor':
      return 'background';
    case 'action':
      return 'script';
    case 'initAction':
      return 'initAction';
    default:
      return 'frame';
  }
};

export const summarizeItem = (item: FrameItem): string => {
  switch (item.type) {
    case 'placeObject': {
      const parts: string[] = [];

      if (item.character !== undefined) {
        parts.push(`#${item.character}`);
      }
      if (item.name) {
        parts.push(`"${item.name}"`);
      }
      if (item.translate) {
        parts.push(l10n.t('at {0}, {1}', item.translate[0], item.translate[1]));
      }
      if (item.flags & PLACE_FLAGS.move) {
        parts.push('move');
      }
      if (item.clipActions?.length) {
        parts.push(
          item.clipActions
            .map((clip) => formatBitNames(clip.events, CLIP_EVENTS))
            .join(', '),
        );
      }
      return parts.join(' · ');
    }
    case 'frameLabel':
      return `"${item.label}"`;
    case 'backgroundColor':
      return '0x' + (item.color >>> 0).toString(16).padStart(8, '0');
    case 'action':
      return '0x' + item.block.toString(16);
    default:
      return '';
  }
};

export const summarizeButtonRecord = (record: ButtonRecord): string => {
  const states = (
    [
      ['up', 0x1],
      ['over', 0x2],
      ['down', 0x4],
      ['hit', 0x8],
    ] as [string, number][]
  )
    .filter(([, bit]) => record.flags & bit)
    .map(([name]) => name);

  return `#${record.character} @${record.depth} · ${states.join(' ') || l10n.t('no state')}`;
};

export const moveTarget = (length: number, from: number, to: number): number =>
  Math.max(0, Math.min(length - 1, to));

export const floatsToBytes = (
  color: readonly number[],
): [number, number, number, number] =>
  color.map((each) => Math.max(0, Math.min(255, Math.round(each * 255)))) as [
    number,
    number,
    number,
    number,
  ];

export const bytesToFloats = (
  bytes: readonly number[],
): [number, number, number, number] =>
  bytes.map((each) => Math.max(0, Math.min(255, each)) / 255) as [
    number,
    number,
    number,
    number,
  ];

export const cssColour = (r: number, g: number, b: number, a = 255): string =>
  `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 100) / 100})`;

export const hexColour = (r: number, g: number, b: number): string =>
  '#' + [r, g, b].map((each) => each.toString(16).padStart(2, '0')).join('');

export const parseHexColour = (
  text: string,
): [number, number, number] | undefined => {
  const found = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text.trim());

  return found
    ? [parseInt(found[1], 16), parseInt(found[2], 16), parseInt(found[3], 16)]
    : undefined;
};

export const matchesSearch = (text: string, query: string): boolean => {
  const haystack = text.toLowerCase();

  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
};
