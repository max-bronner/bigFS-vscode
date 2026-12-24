import type { MapEdit } from '../../formats/map/mapEdit';
import type { MapEnvironment } from '../../formats/map/mapEnvironment';
import type { MapLight, MapLighting } from '../../formats/map/mapFile';
import { element } from '../shared/element';
import { l10n } from '../../core/l10n';
import { createColourPicker } from '../shared/createColourPicker';

const TIMES_OF_DAY = [l10n.t('Morning'), l10n.t('Afternoon'), l10n.t('Evening'), l10n.t('Night')];

export type LightEdit = Extract<MapEdit, { kind: 'light' }> & { label: string };

export const LIGHT_NAMES = [
  l10n.t('Terrain sun'),
  l10n.t('Object sun'),
  l10n.t('Object accent 1'),
  l10n.t('Object accent 2'),
  l10n.t('Terrain accent 1'),
  l10n.t('Terrain accent 2'),
  l10n.t('Infantry sun'),
  l10n.t('Infantry accent 1'),
  l10n.t('Infantry accent 2'),
];

const formatTriple = (values: readonly number[]) =>
  values.map((value) => value.toFixed(2).replace(/^(-?)0\./, '$1.')).join(' ');

const toCss = (values: readonly number[]) =>
  `rgb(${values.map((value) => Math.round(Math.min(Math.max(value, 0), 1) * 255)).join(', ')})`;

export const describeShadowColour = (argb: number): string =>
  `#${(argb & 0xffffff).toString(16).padStart(6, '0')}, alpha ${(argb >>> 24) & 0xff}`;

const createLightCell = (light: MapLight | undefined): HTMLTableCellElement => {
  const cell = element('td');

  if (!light) {
    cell.append(element('div', '—', 'muted'));
    return cell;
  }
  for (const [field, values, isColour] of [
    [l10n.t('Ambient'), light.ambient, true],
    [l10n.t('Colour'), light.color, true],
    [l10n.t('Direction'), light.direction, false],
  ] as const) {
    const line = element('div');

    line.title = field;
    if (isColour) {
      const swatch = element('span', undefined, 'swatch');

      swatch.style.background = toCss(values);
      line.append(swatch);
    } else {
      line.append(element('span', '→', 'swatch-arrow'));
    }
    line.append(document.createTextNode(formatTriple(values)));
    cell.append(line);
  }
  return cell;
};

export const createLightingSection = (
  lights: readonly MapLight[][],
  facts?: Pick<MapLighting, 'shadowColor' | 'noCloudFactor'>,
): HTMLDetailsElement => {
  const section = element('details');
  const table = element('table', undefined, 'lights');
  const head = element('tr');

  section.append(element('summary', l10n.t('Lighting')));
  head.append(element('th', ''), ...TIMES_OF_DAY.map((name) => element('th', name)));
  table.append(head);
  LIGHT_NAMES.forEach((name, slot) => {
    const row = element('tr');

    row.append(element('th', name), ...TIMES_OF_DAY.map((_, time) => createLightCell(lights[time]?.[slot])));
    table.append(row);
  });
  const scroller = element('div', undefined, 'lights-scroller');

  scroller.append(table);
  section.append(scroller, element('p', l10n.t('Each cell: ambient, colour, direction. Edit lights changes them.'), 'muted'));

  const list = element('dl');
  const shadowColor = facts?.shadowColor;

  if (shadowColor !== undefined) {
    const value = element('dd');
    const swatch = element('span', undefined, 'swatch');

    swatch.style.background = `#${(shadowColor & 0xffffff).toString(16).padStart(6, '0')}`;
    value.append(swatch, document.createTextNode(describeShadowColour(shadowColor)));
    list.append(element('dt', l10n.t('Shadow colour')), value);
  }
  if (facts?.noCloudFactor) {
    const value = element('dd', formatTriple(facts.noCloudFactor));

    value.title = l10n.t('The ground\'s sun is scaled by this with the clouds off (C in the 3D view)');
    list.append(element('dt', l10n.t('No-cloud factor')), value);
  }
  if (list.childElementCount) {
    section.append(list);
  }
  return section;
};

let editedLight = 0;

export const createLightEditor = (lights: readonly MapLight[][], isReadOnly: boolean, send: (edit: LightEdit) => void): HTMLDetailsElement => {
  const section = element('details');
  const picker = element('select');
  const body = element('div');

  section.append(element('summary', l10n.t('Edit lights')));
  LIGHT_NAMES.forEach((name, slot) => picker.append(Object.assign(element('option', name), { value: String(slot), selected: slot === editedLight })));
  picker.setAttribute('aria-label', l10n.t('Light to edit'));

  const fill = () => {
    body.replaceChildren();
    TIMES_OF_DAY.forEach((time, config) => {
      const light = lights[config]?.[editedLight];

      if (!light) {
        return;
      }
      body.append(element('h3', time));
      for (const field of ['ambient', 'color', 'direction'] as const) {
        const row = element('div', undefined, 'light');
        const values = light[field].slice();
        const sendValues = () =>
          send({
            kind: 'light',
            config,
            light: editedLight,
            field,
            value: values as [number, number, number],
            label: l10n.t('Set {0} {1} {2}', time, LIGHT_NAMES[editedLight].toLowerCase(), field === 'color' ? 'colour' : field),
          });

        row.append(element('label', field));
        if (field !== 'direction') {
          const picker = createColourPicker({
            value: { red: values[0], green: values[1], blue: values[2], alpha: 1 },
            label: `${time} · ${LIGHT_NAMES[editedLight]} · ${field === 'ambient' ? l10n.t('Ambient') : l10n.t('Colour')}`,
            scale: 1,
            shouldCommitOnClose: true,
            onChange: (colour) => {
              values.splice(0, 3, colour.red, colour.green, colour.blue);
              sendValues();
            },
          });

          picker.element.disabled = isReadOnly;
          row.append(picker.element);
        } else {
          row.append(element('span'));
        }
        values.forEach((value, index) => {
          const input = element('input');

          input.value = String(Math.round(value * 1000) / 1000);
          input.disabled = isReadOnly;
          input.setAttribute('aria-label', `${time} ${LIGHT_NAMES[editedLight]} ${field} ${'xyz'[index]}`);
          input.onchange = () => {
            const number = Number(input.value);

            if (input.value.trim() === '' || !Number.isFinite(number)) {
              input.classList.add('invalid');
              return;
            }
            input.classList.remove('invalid');
            values[index] = number;
            sendValues();
          };
          row.append(input);
        });
        body.append(row);
      }
    });
  };

  picker.onchange = () => {
    editedLight = Number(picker.value) || 0;
    fill();
  };
  fill();
  section.append(picker, body);
  return section;
};


export const createEnvironmentSection = (environment: MapEnvironment | undefined): HTMLDetailsElement => {
  const section = element('details');
  const facts = element('dl');
  const fact = (term: string, text: string) => facts.append(element('dt', term), element('dd', text));

  section.append(element('summary', l10n.t('Environment')));
  if (!environment) {
    section.append(element('p', l10n.t('This map stores no environment settings.'), 'muted'));
    return section;
  }
  fact(l10n.t('Macro texture'), environment.macroTexture || '—');
  fact(l10n.t('Stretched'), environment.isMacroTextureStretched ? l10n.t('yes, once over the map') : l10n.t('no, repeated'));
  fact(l10n.t('Cloud texture'), environment.cloudTexture || '—');
  fact(l10n.t('Deepest alpha at'), environment.waterMaxAlphaDepth === undefined ? '—' : String(environment.waterMaxAlphaDepth));
  fact(l10n.t('Deep water alpha'), environment.deepWaterAlpha === undefined ? '—' : String(environment.deepWaterAlpha));
  section.append(facts);
  return section;
};
