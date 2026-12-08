import { formatCount } from '../../core/messages';
import type { PlannedModelWrite } from '../../game/modelExchange/planModelWrites';
import { l10n } from '../../core/l10n';

export interface ModelSaveNotice {
  kind: 'written' | 'unsaved' | 'unchanged' | 'refused';
  message: string;
}

const MAX_FOLDERS = 2;

const getFolder = (gamePath: string) => gamePath.slice(0, gamePath.lastIndexOf('/') + 1);
const getFileName = (gamePath: string) => gamePath.slice(gamePath.lastIndexOf('/') + 1);

const listWrittenFiles = (written: readonly PlannedModelWrite[], model: string): string => {
  const models = written.filter((write) => /\.w3d$/i.test(write.gamePath));
  const named = models.filter((write) => getFileName(write.gamePath).toLowerCase() === model.toLowerCase());
  const others = models.length - named.length;
  const textures = written.length - models.length;
  const parts = [
    ...named.map((write) => getFileName(write.gamePath)),
    ...(others ? [named.length
      ? formatCount(others, l10n.t('other W3D file'), l10n.t('other W3D files'))
      : formatCount(others, l10n.t('W3D file'), l10n.t('W3D files'))] : []),
    ...(textures ? [formatCount(textures, l10n.t('texture'), l10n.t('textures'))] : []),
  ];

  return parts.length > 1 ? l10n.t('{0} and {1}', parts.slice(0, -1).join(', '), parts[parts.length - 1]) : parts[0];
};

export const describeModelSave = (
  result: { written: readonly PlannedModelWrite[]; refusal?: string; isUnsaved?: boolean },
  target: string,
  model: string,
  program: string,
): ModelSaveNotice => {
  if (result.refusal) {
    return { kind: 'refused', message: l10n.t('The save in {0} was not taken for {1}: {2}', program, target, result.refusal) };
  }
  if (!result.written.length) {
    return { kind: 'unchanged', message: l10n.t('No changes found in the save in {0}; nothing was taken.', program) };
  }
  const files = listWrittenFiles(result.written, model);

  if (result.isUnsaved) {
    return {
      kind: 'unsaved',
      message: l10n.t('The save in {0} changed {1}, but it could not be written into {2}; it is unsaved in the model\'s editor, where Ctrl+S tries again and Ctrl+Z undoes it.', program, files, target),
    };
  }
  const folders = [...new Set(result.written.map((write) => getFolder(write.gamePath)))];
  const where = folders.length <= MAX_FOLDERS ? folders.map((folder) => folder || l10n.t('the top folder')).join(' and ') : l10n.t('their game paths');

  return {
    kind: 'written',
    message: l10n.t('The save in {0} wrote {1} into {2} at {3}. Ctrl+Z in the model\'s editor undoes it.', program, files, target, where),
  };
};
