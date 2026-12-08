import type { BlingView, HeroView, PowerView } from './protocol';
import { l10n } from '../../core/l10n';

export const describeBanner = (hero: HeroView): string[] => {
  const notes: string[] = [];

  if (hero.readOnly) {
    notes.push(
      l10n.t('Read-only: this file belongs to a game install or a read-only source. Use Save As to keep an edited copy.'),
    );
  }
  if (!hero.hasSystem) {
    notes.push(
      l10n.t('No CreateAHeroSystem was found in the INI files, so classes, bling and powers are shown as stored.'),
    );
  }
  if (hero.file.storedCrc !== undefined && !hero.file.document) {
    notes.push(
      l10n.t('The stored checksum does not match the file; the game would drop this hero. Saving writes the correct one.'),
    );
  }
  return notes;
};

export const describePoints = (points: HeroView['points']): string =>
  points
    ? l10n.t('{0} (derived from the bling choices; the file does not store points)', points.total === undefined
          ? l10n.t('The subclass does not say how many points it has.')
          : l10n.t('{0} of {1} spent', points.spent, points.total))
    : l10n.t('Not stored in the file; shown when the class and subclass resolve.');

export const describePower = (power: PowerView): string =>
  [
    power.label,
    power.specialPower &&
      l10n.t('special power {0}{1}', power.specialPower, power.specialPowerKnown === false ? l10n.t(' (not found)') : ''),
  ]
    .filter(Boolean)
    .join(', ');

export const describeBling = (bling: BlingView): string =>
  [bling.binder, bling.kind, bling.upgrade, bling.label]
    .filter(Boolean)
    .join(' - ');

const formatHex32 = (value: number): string => value.toString(16).padStart(8, '0');

export const describeChecksum = (file: HeroView['file']): string =>
  l10n.t('{0}, will save as {1}', file.storedCrc === undefined ? l10n.t('none stored') : l10n.t('stored {0}', formatHex32(file.storedCrc)), formatHex32(file.crc));

export const describeVersion = (version: number): string =>
  version + (version < 8 ? l10n.t(' (saving writes version 8)') : '');
