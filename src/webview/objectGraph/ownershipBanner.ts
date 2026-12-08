import { l10n } from '../../core/l10n';
import { createButton } from '../shared/createButton';
import { element } from '../shared/element';
import { EDIT_IN_MOD_LABEL, describeOwnVersion } from './copyLabels';
import type { PageContext } from './pageState';
import type { GraphOwnership } from './protocol';

export interface OwnershipBannerContext extends PageContext {
  notify(text: string): void;
  setAwaitingDrawing(isAwaiting: boolean): void;
}

export interface OwnershipBanner {
  element: HTMLElement;
  show(ownership: GraphOwnership | undefined): void;
}

export const createOwnershipBanner = ({ state, vscode, notify, setAwaitingDrawing }: OwnershipBannerContext): OwnershipBanner => {
  const banner = element('div', undefined, 'ownership-banner');

  banner.hidden = true;
  banner.setAttribute('role', 'note');

  const show = (ownership: GraphOwnership | undefined) => {
    const object = state.sentGraph?.nodes.find((node) => node.kind === 'object');
    const path = object?.place?.path;

    banner.hidden = !ownership || ownership.canWrite || !path;
    if (banner.hidden || !ownership || !path) {
      banner.replaceChildren();
      return;
    }

    const file = path.split(/[\\/]/).pop() ?? path;
    const text = element('span', l10n.t("In the game's files: {0}.", path), 'ownership-text');
    const parts: (HTMLElement | string)[] = [element('span', '🔒', 'ownership-icon'), text];

    const asked = state.revision;
    const own = createButton(EDIT_IN_MOD_LABEL, describeOwnVersion(file, ownership.mod), () => {
      if (state.isAwaitingDrawing) {
        notify(l10n.t('Still writing the last change…'));
        return;
      }
      setAwaitingDrawing(true);
      notify(l10n.t('Copying {0} into the mod…', file));
      vscode.postMessage({ kind: 'own', revision: asked, node: object!.id });
    });

    own.className = 'link';
    own.dataset.focus = 'ownership-banner';
    parts.push(' ', own);
    if (ownership.reason) {
      parts.push(' ', element('span', ownership.reason, 'muted'));
    }
    banner.replaceChildren(...parts);
  };

  return { element: banner, show };
};
