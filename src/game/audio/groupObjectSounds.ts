import { l10n } from '../../core/l10n';

export interface ObjectSound {
  field: string;
  name: string;
  module?: string;
}

export interface LabelledSound extends ObjectSound {
  label: string;
}

export interface SoundGroup {
  title: string;
  sounds: LabelledSound[];
}

const OCCASIONS: readonly [string, RegExp][] = [
  [l10n.t('Announcer'), /^eva|evaevent|announcement/],
  [l10n.t('Selected'), /^voiceselect/],
  [
    l10n.t('Ordered to attack'),
    /^voice(enterstate)?(attack|desperateattack|startcharging)/,
  ],
  [
    l10n.t('Ordered to move'),
    /^voice(enterstate)?(move|retreat|combinewithhorde)/,
  ],
  [
    l10n.t('Ordered to guard, garrison or enter'),
    /^voice(enterstate)?(guard|garrison|deliverring|enter|initiatecapture)/,
  ],
  [
    l10n.t('Abilities and weapon switches'),
    /^voice(enterstate)?(specialability|special|initiate|primaryweapon|secondaryweapon|extinguish)/,
  ],
  [
    l10n.t('Created, built or promoted'),
    /^(voice|sound)(created|fullycreated|build|nobuild|repair|supply|taskcomplete|upgrade|promoted)/,
  ],
  [l10n.t('Reactions'), /^voice(fear|gethealed|alert|defect)|^soundstealth/],
  [
    l10n.t('Hurt, hit or dying'),
    /^sound(on.*damaged|impact|falling|ondestroyed|die|death)|death|^die/,
  ],
  [
    l10n.t('Moving, gates and deploying'),
    /^sound(move|crushing|openinggate|closinggate|finished.*gate|deploy|undeploy|enter$|exit$)/,
  ],
  [l10n.t('Ambient'), /^soundambient/],
];

const BARE_FIELD = /^(sound|soundtoplay|soundstate)$/;
const DEATH_MODULE = /death|die|collapse|topple/i;

const LISTED = [
  l10n.t('Selected'),
  l10n.t('Ordered to move'),
  l10n.t('Ordered to attack'),
  l10n.t('Ordered to guard, garrison or enter'),
  l10n.t('Abilities and weapon switches'),
  l10n.t('Created, built or promoted'),
  l10n.t('Reactions'),
  l10n.t('Hurt, hit or dying'),
  l10n.t('Moving, gates and deploying'),
  l10n.t('Ambient'),
  l10n.t('Announcer'),
  l10n.t('Other'),
];

export const describeSoundField = (field: string): string => {
  const startsState = /^VoiceEnterState(?=.)/i.test(field);
  const core = field
    .replace(/^VoiceEnterState(?=.)/i, '')
    .replace(/^(Voice|Sound|EvaEvent)(?=[A-Z])/, '');
  const words = core
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  const sentence = words.charAt(0).toUpperCase() + words.slice(1);

  return startsState ? l10n.t('{0}, as it starts', sentence) : sentence;
};

export const groupObjectSounds = (sounds: readonly ObjectSound[]): SoundGroup[] => {
  const groups = new Map<string, LabelledSound[]>(LISTED.map((title) => [title, []]));

  for (const sound of sounds) {
    const key = sound.field.toLowerCase();
    const module = BARE_FIELD.test(key) ? sound.module : undefined;
    const title =
      module && DEATH_MODULE.test(module)
        ? l10n.t('Hurt, hit or dying')
        : (OCCASIONS.find(([, fields]) => fields.test(key))?.[0] ?? l10n.t('Other'));
    const label = module ? describeSoundField(module) : describeSoundField(sound.field);

    groups.get(title)!.push({ ...sound, label });
  }
  return [...groups].flatMap(([title, listed]) =>
    listed.length
      ? [{ title, sounds: listed.sort((a, b) => a.label.localeCompare(b.label)) }]
      : [],
  );
};
