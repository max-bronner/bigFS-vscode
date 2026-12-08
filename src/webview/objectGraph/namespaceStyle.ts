import { l10n } from '../../core/l10n';

export interface NamespaceFamily {
  name: string;
  hue: number;
  chroma: number;
  icon: string;
  examples: string;
}

const family = (name: string, hue: number, icon: string, examples: string, chroma = 1): NamespaceFamily => ({
  name,
  hue,
  chroma,
  icon,
  examples,
});

const FAMILIES = {
  combat: family(l10n.t('Combat'), 0, 'M3 13L12 4M10 2.5L13.5 6M2 14l2-2M5 9.5l1.5 1.5', l10n.t('weapons, armor, damage effects')),
  abilities: family(l10n.t('Abilities'), 50, 'M8 1.5l1.9 4.4 4.6.3-3.6 3 1.2 4.6L8 11.2l-4.1 2.6 1.2-4.6-3.6-3 4.6-.3z', l10n.t('special powers, buttons, command sets')),
  look: family(l10n.t('Look'), 260, 'M8 1l1.4 5.6L15 8l-5.6 1.4L8 15l-1.4-5.6L1 8l5.6-1.4z', l10n.t('effects, particles, models, images')),
  movement: family(l10n.t('Movement'), 210, 'M2 4l5 4-5 4M8 4l5 4-5 4', l10n.t('locomotors')),
  upgrades: family(l10n.t('Upgrades'), 105, 'M8 2v12M3 7l5-5 5 5', l10n.t('upgrades, sciences, levels')),
  sounds: family(l10n.t('Sounds'), 0, 'M2 6h3l4-3v10l-4-3H2zM11.5 5.5c1.3 1.5 1.3 3.5 0 5', l10n.t('sounds, voices, music'), 0),
  text: family(l10n.t('Text'), 160, 'M3 3h10M8 3v10', l10n.t('text labels')),
  spawns: family(l10n.t('Produces'), 310, 'M3 3h10v10H3zM8 5.5v5M5.5 8h5', l10n.t('objects and creation lists')),
  other: family(l10n.t('Other'), 210, 'M8 5a3 3 0 1 0 0 6 3 3 0 1 0 0-6', l10n.t('anything else'), 0.25),
};

const FAMILY_OF: Record<string, NamespaceFamily> = {
  weapon: FAMILIES.combat,
  armor: FAMILIES.combat,
  damagefx: FAMILIES.combat,
  autoresolvebody: FAMILIES.combat,
  autoresolvecombatchain: FAMILIES.combat,
  autoresolveleadership: FAMILIES.combat,
  autoresolvearmor: FAMILIES.combat,
  autoresolveweapon: FAMILIES.combat,
  autoresolvehandicaplevel: FAMILIES.combat,
  autoresolvereinforcementschedule: FAMILIES.combat,
  crowdresponse: FAMILIES.combat,
  specialpower: FAMILIES.abilities,
  commandbutton: FAMILIES.abilities,
  commandset: FAMILIES.abilities,
  modifierlist: FAMILIES.abilities,
  stancetemplate: FAMILIES.abilities,
  mousecursor: FAMILIES.abilities,
  radiuscursortemplate: FAMILIES.abilities,
  fxlist: FAMILIES.look,
  fxparticlesystem: FAMILIES.look,
  particlesystem: FAMILIES.look,
  mappedimage: FAMILIES.look,
  model: FAMILIES.look,
  modelconditionstate: FAMILIES.look,
  animationstate: FAMILIES.look,
  transitionstate: FAMILIES.look,
  video: FAMILIES.look,
  weatherdata: FAMILIES.look,
  animation: FAMILIES.look,
  skyboxtextureset: FAMILIES.look,
  locomotor: FAMILIES.movement,
  upgrade: FAMILIES.upgrades,
  science: FAMILIES.upgrades,
  experiencelevel: FAMILIES.upgrades,
  experiencescalartable: FAMILIES.upgrades,
  rank: FAMILIES.upgrades,
  audioevent: FAMILIES.sounds,
  dialogevent: FAMILIES.sounds,
  musictrack: FAMILIES.sounds,
  multisound: FAMILIES.sounds,
  ambientstream: FAMILIES.sounds,
  streamedsound: FAMILIES.sounds,
  newevaevent: FAMILIES.sounds,
  emotionnugget: FAMILIES.sounds,
  livingworldsound: FAMILIES.sounds,
  largegroupaudiomap: FAMILIES.sounds,
  string: FAMILIES.text,
  text: FAMILIES.text,
  object: FAMILIES.spawns,
  childobject: FAMILIES.spawns,
  objectreskin: FAMILIES.spawns,
  objectcreationlist: FAMILIES.spawns,
  livingworldobject: FAMILIES.spawns,
  livingworldanimobject: FAMILIES.spawns,
  cratedata: FAMILIES.spawns,
};

export const getNamespaceFamily = (namespace: string): NamespaceFamily =>
  FAMILY_OF[namespace.toLowerCase()] ?? FAMILIES.other;

export const NAMESPACE_FAMILIES: readonly NamespaceFamily[] = Object.values(FAMILIES);

export const describeNamespace = (namespace: string): string => {
  const words = namespace.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [namespace];

  return words
    .map((word, at) => (at === 0 || /^[A-Z]{2,}$/.test(word) ? word : word.toLowerCase()))
    .join(' ');
};
