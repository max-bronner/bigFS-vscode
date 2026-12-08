import type { NamedRule, ParameterRule, SuggestionKind } from './suggestionKinds';
import { l10n } from '../../core/l10n';

export const PARAMETER_RULES: readonly ParameterRule[] = [
  {
    call: /^SetPalantirFrameState$/i,
    parameter: /^state$/i,
    kind: 'sideState',
    basis:
      l10n.t('mint binds _good or _evil from the player template\'s Evil; the Single forms are the movie\'s own frames'),
  },
  {
    call: /^SetFaction$/i,
    parameter: /^bttnState$/i,
    kind: 'side',
    basis: l10n.t('mint binds the player template\'s Side; the movie adds the underscore'),
  },
  {
    call: /^SetPlayerFaction$/i,
    parameter: /^faction$/i,
    kind: 'side',
    basis:
      l10n.t('inferred: retail never calls it; the movie joins an underscore to the player template\'s Side'),
  },
];

export const IMAGE_RULES: readonly NamedRule[] = [
  {
    name: /FactionIcon|PlayerIcon\d*$|Tabs_Image\d+$|PlayerFaction_\d+$/i,
    kind: 'factionIcon',
    basis:
      l10n.t('mint binds AptIcon plus the side (the PlayerFaction_N keys of the conflict results are inferred from their name)'),
  },
  {
    name: /(^|\.)UIClip\.Level\.\d+$/i,
    kind: 'rankIcon',
    basis: l10n.t('mint binds AptRankIcon plus the side and the level'),
  },
  {
    name: /^(MyPowerIcon_\d+|SelectPower_\d+_\d+|PalantirBttn_\d+)$/i,
    kind: 'powerIcon',
    basis:
      l10n.t('mint binds the ButtonImage of the create-a-hero power button (one with CreateAHeroUIAllowableUpgrades); a palantir slot may also show its template\'s own button'),
  },
  {
    name: /^Cah::ClassIcon\d+$/i,
    kind: 'classIcon',
    basis: l10n.t('mint binds the IconImage of a CreateAHeroClass'),
  },
  {
    name: /^Cah::TypeIcon\d+$/i,
    kind: 'typeIcon',
    basis: l10n.t('mint binds the IconImage of a SubClass'),
  },
  {
    name: /_Hero\d+Image$/i,
    kind: 'heroImage',
    basis: l10n.t('mint binds the ButtonImage of an object with KindOf HERO (as its parents\' fields compose)'),
  },
  {
    name: /(^|[._])Portrait$|IconSlotPortrait\d*$|^StrategicVeterancy:UnitImage_\d+$/i,
    kind: 'unitPortrait',
    basis:
      l10n.t('mint binds an object\'s SelectPortrait to the portrait and veterancy surfaces; the army icon slots are inferred'),
  },
  {
    name: /^InGameSpellBook.*Image$/i,
    kind: 'spellImage',
    basis: l10n.t('mint binds the ButtonImage of the spell book command button, one that names a Science'),
  },
  {
    name: /_Image$/i,
    kind: 'buttonImage',
    basis: l10n.t('mint binds a command button\'s ButtonImage'),
  },
];

export const EXTERN_RULES: readonly NamedRule[] = [
  {
    name: /^TimeLine:PlayerColor:\d+$/i,
    kind: 'colourHex',
    basis:
      l10n.t('mint writes the seat\'s MultiplayerColor RGBColor as 0x and the 24-bit value in hex, 0 for black'),
  },
  {
    name: /^GameLoading:PlayerColor:\d+$/i,
    kind: 'colourArgb',
    basis:
      l10n.t('mint writes the seat\'s MultiplayerColor RGBColor with alpha 255 as one decimal number'),
  },
];

export const IMAGE_NAME_PATTERNS: Partial<Record<SuggestionKind, RegExp>> = {
  factionIcon: /^AptIcon[A-Za-z]+$/,
  rankIcon: /^AptRankIcon[A-Za-z]*\d+$/,
};
