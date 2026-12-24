import type { MapFile } from '../../formats/map/mapFile';
import { applyMapEditSplices } from '../../formats/map/mapEdit';
import type { MapEdit } from '../../formats/map/mapEdit';
import { createMapEditStep } from '../../formats/map/mapEditStep';
import { describeError } from '../../core/errors';
import { recordSnapshotStep } from '../../platform/webview/snapshotEditor';
import type { SnapshotDocument, SnapshotEditEvents } from '../../platform/webview/snapshotEditor';
import { l10n } from '../../core/l10n';

export const READ_ONLY_MESSAGE =
  l10n.t('This map is read-only: it is part of a game install. Copy it into the workspace to edit it.');

const MAX_LABEL_LENGTH = 120;

const FALLBACK_LABELS: Record<MapEdit['kind'], string> = {
  timeOfDay: l10n.t('Set time of day'),
  dict: l10n.t('Set property'),
  property: l10n.t('Set property'),
  object: l10n.t('Change object'),
  objectAdd: l10n.t('Add object'),
  roadAdd: l10n.t('Add road segment'),
  objectDelete: l10n.t('Delete object'),
  waypointLink: l10n.t('Change waypoint link'),
  areaSet: l10n.t('Change area'),
  areaAdd: l10n.t('Add area'),
  areaDelete: l10n.t('Delete area'),
  teamAdd: l10n.t('Add team'),
  sideAdd: l10n.t('Add player'),
  sideDelete: l10n.t('Remove player'),
  teamDelete: l10n.t('Delete team'),
  mpPositions: l10n.t('Add multiplayer positions'),
  scriptActive: l10n.t('Turn script on or off'),
  scriptRename: l10n.t('Rename in scripts'),
  scriptSet: l10n.t('Change script'),
  scriptInsert: l10n.t('Add script'),
  scriptDelete: l10n.t('Delete script'),
  scriptMove: l10n.t('Move script'),
  light: l10n.t('Set light'),
  terrainPatch: l10n.t('Change terrain'),
  textureClassAdd: l10n.t('Add texture'),
  waterAdd: l10n.t('Add water'),
  waterSet: l10n.t('Change water'),
  waterDelete: l10n.t('Delete water'),
  batch: l10n.t('Edit map'),
};

export const getEditLabel = (edit: MapEdit): string => {
  const label = typeof edit.label === 'string' ? edit.label.replace(/\s+/g, ' ').trim() : '';

  return label ? label.slice(0, MAX_LABEL_LENGTH) : (FALLBACK_LABELS[edit.kind] ?? FALLBACK_LABELS.batch);
};

export const recordMapEdit = (
  events: SnapshotEditEvents<SnapshotDocument<MapFile>>,
  document: SnapshotDocument<MapFile>,
  edit: MapEdit,
): boolean => {
  if (document.isReadOnly) {
    throw new Error(READ_ONLY_MESSAGE);
  }

  const before = document.snapshot;
  let applied: ReturnType<typeof applyMapEditSplices>;

  try {
    applied = applyMapEditSplices(before, edit);
  } catch (error) {
    throw new Error(l10n.t('The edit was refused: {0}', describeError(error)));
  }

  if (applied.map === before) {
    return false;
  }
  recordSnapshotStep(events, document, getEditLabel(edit), applied.map, createMapEditStep(before, applied.map, applied.splices));
  return true;
};
