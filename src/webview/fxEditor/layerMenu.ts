import { l10n } from '../../core/l10n';
import type { EffectDefinition } from '../../game/fx/composedEffect';
import { PARTICLE_TEMPLATES } from '../../formats/particles/particleTemplates';
import { createOptionMenu } from '../shared/createOptionMenu';
import { element } from '../shared/element';
import { edit, findDefinition, on, post, state } from './page';

const MAX_LISTED = 50;

const NUGGET_LAYERS = [
  ['Sound', () => l10n.t('Sound')],
  ['ViewShake', () => l10n.t('View shake')],
  ['TerrainScorch', () => l10n.t('Scorch')],
  ['LightPulse', () => l10n.t('Light')],
] as const;

const findTargetList = (): EffectDefinition | undefined =>
  [findDefinition(state.selection?.definition), findDefinition(state.effect?.root)].find((each) => each?.kind === 'fxList');

export const createLayerMenu = () => {
  let isListed = false;
  const filter = element('input', undefined, 'layer-filter');
  const copies = element('div', undefined, 'layer-copies');

  filter.type = 'search';
  filter.placeholder = l10n.t('Copy an existing system…');
  filter.setAttribute('aria-label', filter.placeholder);

  const getIndex = (list: EffectDefinition) => {
    const selected = list.nuggets.findIndex((nugget) => state.selection?.definition === list.id && nugget.line === state.selection.block);

    return selected < 0 ? list.nuggets.length : selected + 1;
  };

  const item = (label: string, title: string | undefined, run: (list: EffectDefinition) => void) => {
    const button = element('button', label, 'add-item');

    button.type = 'button';
    if (title) {
      button.title = title;
    }
    button.addEventListener('click', () => {
      const list = findTargetList();

      menu.close();
      if (list) {
        run(list);
      }
    });
    return button;
  };

  const listCopies = () => {
    const wanted = filter.value.trim().toLowerCase();
    const found = state.effects.filter((each) => each.kind === 'particleSystem' && (!wanted || each.name.toLowerCase().includes(wanted)));

    copies.replaceChildren(
      ...(wanted
        ? found.slice(0, MAX_LISTED).map((each) => item(each.name, undefined, (list) => edit({ kind: 'copyLayer', definition: list.id, name: each.name, index: getIndex(list) })))
        : []),
      ...(wanted && !found.length ? [element('div', l10n.t('No effect matches {0}', filter.value.trim()), 'add-heading')] : []),
    );
    menu.place();
  };

  const menu = createOptionMenu({
    label: l10n.t('+ Layer'),
    title: l10n.t('Add a particle system, sound, view shake, scorch or light to the effect'),
    className: 'add-menu layer-menu',
    onOpen: () => {
      const list = findTargetList();

      if (!list) {
        menu.panel.replaceChildren(element('div', l10n.t('Layers are added to an FX list: open or create one'), 'add-heading'));
        return;
      }
      filter.value = '';
      if (!isListed && !state.effects.length) {
        isListed = true;
        post({ kind: 'listEffects' });
      }
      menu.panel.replaceChildren(
        element('div', l10n.t('New particle system'), 'add-heading'),
        ...PARTICLE_TEMPLATES.map((template, at) =>
          item(template.label, template.detail, (into) =>
            edit({ kind: 'createDefinition', definitionKind: 'particleSystem', template: at, definition: into.id, wire: { kind: 'nugget', index: getIndex(into) } }),
          ),
        ),
        element('div', l10n.t('Other layers'), 'add-heading'),
        ...NUGGET_LAYERS.map(([keyword, label]) =>
          item(label(), undefined, (into) => edit({ kind: 'addNugget', definition: into.id, nugget: keyword, index: getIndex(into) })),
        ),
        element('div', l10n.t('Copy'), 'add-heading'),
        filter,
        copies,
      );
      listCopies();
    },
  });

  filter.addEventListener('input', listCopies);
  on('effects', () => {
    if (menu.isOpen()) {
      listCopies();
    }
  });
  return menu;
};
