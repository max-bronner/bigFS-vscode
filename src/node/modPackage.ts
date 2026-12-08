import * as path from 'path';
import { getArchiveOrderKey } from '../game/install/gameView';
import { l10n } from '../core/l10n';

export type Delivery = 'gameFolder' | 'modFolder';

export interface BaseArchive {
  path: string;
  layer?: number;
  loose?: boolean;
  entries: ReadonlySet<string>;
}

export interface OverrideReport {
  added: string[];
  overrides: { path: string; over: string[] }[];
  ignored: { path: string; keptBy: string }[];
}

export const isSkippedFromPackage = (relativePath: string): boolean =>
  relativePath.split('/').some((segment) => segment.startsWith('.')) ||
  /\.big$/i.test(relativePath);

export const buildOverrideReport = (
  files: string[],
  archiveName: string,
  base: BaseArchive[],
  delivery: Delivery,
): OverrideReport => {
  const report: OverrideReport = { added: [], overrides: [], ignored: [] };
  const mine = getArchiveOrderKey(archiveName);
  const ordered = [...base].sort(
    (a, b) =>
      (a.layer ?? 0) - (b.layer ?? 0) ||
      Number(!!b.loose) - Number(!!a.loose) ||
      (getArchiveOrderKey(a.path) < getArchiveOrderKey(b.path) ? -1 : 1),
  );

  for (const file of files) {
    const key = file.replace(/\\/g, '/').toLowerCase();
    const holders = ordered.filter((archive) => archive.entries.has(key));

    if (!holders.length) {
      report.added.push(file);
      continue;
    }

    const first = holders[0];

    if (
      delivery === 'gameFolder' &&
      (first.layer ?? 0) === 0 &&
      (first.loose || getArchiveOrderKey(first.path) < mine)
    ) {
      report.ignored.push({ path: file, keptBy: first.path });
    } else {
      report.overrides.push({
        path: file,
        over: holders.map((archive) => archive.path),
      });
    }
  }
  return report;
};

export const getDefaultPackageFolder = (
  modFolder: string,
  bases: readonly string[],
  home: string,
): string => {
  const beside = path.dirname(modFolder);

  return bases.some((base) => isInsideOrSame(beside, base)) ? home : beside;
};

export const isInsideOrSame = (candidate: string, folder: string): boolean => {
  const relative = path.relative(
    path.resolve(folder).toLowerCase(),
    path.resolve(candidate).toLowerCase(),
  );

  return (
    relative === '' ||
    (relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative))
  );
};

export const renderOverrideReport = (
  report: OverrideReport,
  archiveName: string,
  delivery: Delivery,
  problems: { path: string; line: number; message: string }[],
  baseKnown: boolean,
): string => {
  const list = (lines: string[]) =>
    lines.length ? lines.map((line) => `- ${line}`).join('\n') : '_none_';
  const total =
    report.added.length + report.overrides.length + report.ignored.length;

  return [
    l10n.t('# Packaging {0}', archiveName),
    '',
    delivery === 'gameFolder'
      ? l10n.t('Copied into the game folder, it loads by its name: it beats a base archive whose path sorts after `{0}`, and loses to one that sorts before.', archiveName)
      : l10n.t('Loaded with `-mod`, it is a layer before the game and wins over every base archive.'),
    '',
    l10n.t('{0} files: {1} override the game, {2} are new, {3} would be ignored.', total, report.overrides.length, report.added.length, report.ignored.length),
    ...(baseKnown
      ? []
      : [
          '',
          l10n.t('> No base game folder is set (`bigfs.baseGameFolder`), so every file counts as new.'),
        ]),
    '',
    l10n.t('## Ignored: a base archive loads first ({0})', report.ignored.length),
    '',
    list(
      report.ignored.map(
        ({ path, keptBy }) =>
          l10n.t('`{0}`: kept by `{1}`; rename the archive to sort before it, or load the mod with `-mod`', path, keptBy),
      ),
    ),
    '',
    l10n.t('## INI errors ({0})', problems.length),
    '',
    list(
      problems.map(
        ({ path, line, message }) => `\`${path}:${line + 1}\`: ${message}`,
      ),
    ),
    '',
    l10n.t('## Overrides ({0})', report.overrides.length),
    '',
    list(
      report.overrides.map(
        ({ path, over }) =>
          l10n.t('`{0}` over {1}', path, over.map((each) => `\`${each}\``).join(', ')),
      ),
    ),
    '',
    l10n.t('## New ({0})', report.added.length),
    '',
    list(report.added.map((path) => `\`${path}\``)),
    '',
  ].join('\n');
};
