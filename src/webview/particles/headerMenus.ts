import { l10n } from '../../core/l10n';
import { createActionMenu } from '../shared/createActionMenu';
import { createOptionMenu } from '../shared/createOptionMenu';
import { $, post } from './page';

const isObject = () => $('context').classList.contains('preview-object');

const definition = { isKnown: false, isInherited: false };
let pending = 0;

const openMenu = createActionMenu(l10n.t('Open'), l10n.t('Open this on a map, in the FX editor or at its definition'), () => [
  {
    label: l10n.t('On the playground map'),
    title: l10n.t('Open the playground map (bigfs.playground.map) with this placed near its centre'),
    onSelect: () => post({ kind: 'openOnMap' }),
  },
  ...(isObject()
    ? [
        { label: l10n.t('Definition'), key: 'F12', title: l10n.t("Open the INI at the object's header"), isDisabled: !definition.isKnown, onSelect: () => post({ kind: 'revealDefinition' }) },
        ...(definition.isInherited
          ? [{ label: l10n.t('Effective definition'), title: l10n.t('The object as the game builds it from its parent, read-only'), onSelect: () => post({ kind: 'showEffectiveDefinition' }) }]
          : []),
      ]
    : [{ label: l10n.t('In the FX Editor'), title: l10n.t('Edit the effect, what it starts and its timing in the FX editor'), onSelect: () => post({ kind: 'openInFxEditor' }) }]),
]);
const saveMenu = createActionMenu(l10n.t('Save'), l10n.t('Write the changes into the INI, as a variant, or forget them'), () => [
  { label: l10n.t('Save'), key: 'Ctrl+S', title: l10n.t('Write the changes into the INI (Ctrl+S)'), isDisabled: !pending, onSelect: () => post({ kind: 'apply' }) },
  {
    label: l10n.t('Save as variant…'),
    title: l10n.t('Write the values here as a new definition after this one, or into the mod for a game file; this one keeps its values'),
    onSelect: () => post({ kind: 'variant' }),
  },
  { label: l10n.t('Reset all'), title: l10n.t('Forget every change not saved: values, colours and keys'), isSeparated: true, isDisabled: !pending, onSelect: () => post({ kind: 'reset' }) },
]);
const toolsMenu = createOptionMenu({ label: l10n.t('Tools'), title: l10n.t('Scale the effect, compare it with the file, or try variations') });

$('openMenu').replaceWith(openMenu.element);
$('saveMenu').replaceWith(saveMenu.element);
saveMenu.element.classList.add('effect-only');
toolsMenu.panel.append(...$('tools').children);
$('tools').remove();
$('toolsMenu').replaceWith(toolsMenu.element);

export const showPendingChanges = (count: number): void => {
  pending = count;
  saveMenu.setLabel(count ? l10n.t('Save ({0})', count) : l10n.t('Save'));
  saveMenu.button.classList.toggle('primary', count > 0);
};

export const showDefinitionPlace = (isKnown: boolean, isInherited: boolean): void => {
  definition.isKnown = isKnown;
  definition.isInherited = isInherited;
};
