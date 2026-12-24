import { createChoiceSelect, create, createField, createFormRow } from './fields';
import {
  describeBanner,
  describeBling,
  describeChecksum,
  describePoints,
  describePower,
  describeVersion,
} from './heroText';
import { captureFocus } from '../shared/captureFocus';
import type { FromCahPage, HeroView } from './protocol';
import { l10n } from '../../core/l10n';
import { formatHexColour, readHexColour } from '../../core/rgbaColour';
import { createColourPicker } from '../shared/createColourPicker';

const byId = (id: string): HTMLElement => document.getElementById(id)!;

const COLOR_NAMES = [l10n.t('Primary'), l10n.t('Secondary'), l10n.t('Tertiary')];

export const renderHero = (
  hero: HeroView,
  post: (message: FromCahPage) => void,
): void => {
  const restoreFocus = captureFocus(document.body);

  buildForm(hero, post);
  restoreFocus();
};

const buildForm = (
  hero: HeroView,
  post: (message: FromCahPage) => void,
): void => {
  const readOnly = hero.readOnly;
  const banner = byId('banner');
  const notes = describeBanner(hero);

  banner.textContent = notes.join(' ');
  banner.hidden = !notes.length;

  byId('hero').replaceChildren(
    ...createFormRow(
      l10n.t('Name'),
      createField(hero.name, readOnly, (value) => ({ kind: 'setName', value }), post),
    ),
    ...createFormRow(
      l10n.t('Id'),
      hero.id === undefined
        ? create('span', {
            className: 'muted',
            textContent: l10n.t('none before record version 7'),
          })
        : createField(hero.id, readOnly, (value) => ({ kind: 'setId', value }), post),
    ),
    ...createFormRow(
      l10n.t('Class'),
      hero.classes.length
        ? createChoiceSelect(
            hero.classes,
            hero.classIndex,
            readOnly,
            (value) => ({ kind: 'setClass', value }),
            post,
          )
        : createField(
            hero.classIndex,
            readOnly,
            (value) => ({ kind: 'setClass', value }),
            post,
            'number',
          ),
    ),
    ...createFormRow(
      l10n.t('Subclass'),
      hero.subclasses.length
        ? createChoiceSelect(
            hero.subclasses,
            hero.subclassIndex,
            readOnly,
            (value) => ({ kind: 'setSubclass', value }),
            post,
          )
        : createField(
            hero.subclassIndex,
            readOnly,
            (value) => ({ kind: 'setSubclass', value }),
            post,
            'number',
          ),
    ),
  );

  byId('colors').replaceChildren(
    ...COLOR_NAMES.flatMap((name, index) => {
      const color = hero.colors[index];
      const picker = createColourPicker({
        value: readHexColour(color.hex) ?? { red: 0, green: 0, blue: 0, alpha: 1 },
        label: l10n.t('{0} colour', name),
        shouldCommitOnClose: true,
        onChange: (picked) => post({ kind: 'setColor', index, value: formatHexColour(picked, false).toLowerCase() }),
      });

      picker.element.disabled = readOnly;
      return createFormRow(
        name,
        create(
          'span',
          {},
          picker.element,
          create('span', {
            className: 'muted',
            textContent: l10n.t(' {0}, alpha {1}', color.hex, color.alpha),
          }),
        ),
      );
    }),
  );

  byId('points').textContent = describePoints(hero.points);

  byId('powers').replaceChildren(
    ...hero.powers.map((power) => {
      const used = power.button !== '';
      const button = createField(
        power.button,
        readOnly,
        (value) => ({
          kind: 'setPower',
          index: power.slot,
          field: 'button',
          value,
        }),
        post,
      );

      if (used && power.buttonKnown === false) {
        button.title = l10n.t('No CommandButton of this name is in the INI index');
      }
      const clear = create('button', {
        textContent: '×',
        title: l10n.t('Clear this slot'),
        disabled: readOnly || !used,
      });

      clear.addEventListener('click', () =>
        post({ kind: 'clearPower', index: power.slot }),
      );
      return create(
        'tr',
        {},
        create('td', { textContent: String(power.slot) }),
        create('td', {}, button),
        create(
          'td',
          {},
          createField(
            power.level,
            readOnly,
            (value) => ({
              kind: 'setPower',
              index: power.slot,
              field: 'level',
              value,
            }),
            post,
            'number',
          ),
          create('span', { className: 'muted', textContent: l10n.t(' slot ') }),
          createField(
            power.commandSlot,
            readOnly,
            (value) => ({
              kind: 'setPower',
              index: power.slot,
              field: 'slot',
              value,
            }),
            post,
            'number',
          ),
        ),
        create('td', {
          className: used && power.buttonKnown === false ? 'bad' : 'muted',
          textContent: describePower(power),
        }),
        create('td', {}, clear),
      );
    }),
  );

  byId('blings').replaceChildren(
    ...hero.blings.map((bling) => {
      const remove = create('button', {
        textContent: '×',
        title: l10n.t('Remove this bling'),
        disabled: readOnly,
      });

      remove.addEventListener('click', () =>
        post({ kind: 'removeBling', index: bling.at }),
      );
      return create(
        'tr',
        {},
        create(
          'td',
          {},
          createField(
            bling.group,
            readOnly,
            (value) => ({
              kind: 'setBling',
              index: bling.at,
              field: 'group',
              value,
            }),
            post,
          ),
        ),
        create(
          'td',
          {},
          createField(
            bling.index,
            readOnly,
            (value) => ({
              kind: 'setBling',
              index: bling.at,
              field: 'index',
              value,
            }),
            post,
            'number',
          ),
        ),
        create('td', {
          className: 'muted',
          textContent: describeBling(bling),
        }),
        create('td', {}, remove),
      );
    }),
  );
  (byId('addBling') as HTMLButtonElement).disabled = readOnly;

  const file = hero.file;

  byId('file').replaceChildren(
    ...createFormRow(
      l10n.t('Record version'),
      create('span', { textContent: describeVersion(hero.version) }),
    ),
    ...createFormRow(l10n.t('Object id'), create('span', { textContent: String(hero.objectId) })),
    ...createFormRow(
      l10n.t('System hero'),
      create('span', {
        textContent: hero.isSystem === undefined ? 'n/a' : String(hero.isSystem),
      }),
    ),
    ...createFormRow(
      l10n.t('Checksum (CRC-32)'),
      create('span', { textContent: describeChecksum(file) }),
    ),
    ...(file.trailing
      ? createFormRow(
          l10n.t('Trailing bytes'),
          create('span', { textContent: l10n.t('{0} (dropped on save)', file.trailing) }),
        )
      : []),
  );
};
