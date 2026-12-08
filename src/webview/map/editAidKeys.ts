import { l10n } from '../../core/l10n';

export type EditAidKeyAction =
  | { kind: 'grid' }
  | { kind: 'measure' }
  | { kind: 'turnPaste'; turn: number }
  | { kind: 'placePaste' }
  | { kind: 'stop' };

export type EditAidKey = Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'repeat'>;

export const PASTE_TURN = Math.PI / 12;

export const getEditAidKeyAction = (event: EditAidKey, isPasting: boolean, isMeasuring: boolean): EditAidKeyAction | undefined => {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return undefined;
  }
  if (event.key === 'Escape') {
    return isPasting || isMeasuring ? { kind: 'stop' } : undefined;
  }
  if (isPasting && event.key === 'Enter') {
    return { kind: 'placePaste' };
  }
  if (isPasting && (event.code === 'KeyQ' || event.code === 'KeyE')) {
    return { kind: 'turnPaste', turn: event.code === 'KeyQ' ? PASTE_TURN : -PASTE_TURN };
  }
  if (event.shiftKey || event.repeat) {
    return undefined;
  }
  return event.code === 'KeyG' ? { kind: 'grid' } : event.code === 'KeyM' ? { kind: 'measure' } : undefined;
};

export const EDIT_AID_HELP: readonly [string, string][] = [
  [l10n.t('Ctrl+C / Ctrl+X / Ctrl+V'), l10n.t('copy, cut and paste objects, waypoints and areas, also between maps (Select)')],
  [l10n.t('Q / E while pasting'), l10n.t('turn the paste; a click or Enter places it, Shift keeps pasting, Escape drops it')],
  [l10n.t('Drag an arrow'), l10n.t('move the selection along X, Y or Z (its height over the ground) only; Ctrl flips Snap (Select)')],
  [l10n.t('Drag the ring'), l10n.t('turn the selection about the vertical, the one turn a map stores; Ctrl flips 15° steps (Select)')],
  ['G', l10n.t('grid at the snap size')],
  ['M', l10n.t('measure: drag for the distance, height difference and slope (Select)')],
];
