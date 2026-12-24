import { l10n } from '../../core/l10n';
import { showNotice } from '../shared/noticeBar';
import { getComponentName } from './componentNames';
import { pickCharacter } from './pickCharacter';
import { startPlacement } from './placeTool';
import { previewCharacter } from './previewCharacter';
import { send } from './send';
import { movie, state } from './state';

export const placeExisting = (shownOnly = false): void => {
  pickCharacter(l10n.t('Place which character?'), state.selected, (character) => {
    const preview = previewCharacter(movie(), character);
    const refused = startPlacement(
      {
        name: getComponentName(movie(), character),
        bounds: preview.bounds,
        paint: preview.paint,
        commit: (at) => send({ kind: 'placeObject', ...at, character }),
      },
      shownOnly,
    );

    if (refused) {
      showNotice(refused);
    }
  });
};
