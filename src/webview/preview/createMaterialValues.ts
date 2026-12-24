import { l10n } from '../../core/l10n';
import type { SceneMesh } from '../../formats/w3d/w3dScene';
import { element } from '../shared/element';
import { applyMaterialValue, listMaterialValues } from './listMaterialValues';
import type { MaterialValueField, MaterialValues } from './listMaterialValues';

export interface MaterialValuesList {
  list: HTMLElement;
  show(meshes: readonly SceneMesh[]): number;
}

export interface MaterialValuesEvents {
  onPreview(): void;
  onCommit(material: MaterialValues, field: MaterialValueField): void;
}

const FIELD_NAMES: Record<string, string> = {
  diffuse: l10n.t('Diffuse'),
  ambient: l10n.t('Ambient'),
  emissive: l10n.t('Emissive'),
  opacity: l10n.t('Opacity'),
  DiffuseColor: l10n.t('Diffuse'),
  SpecularColor: l10n.t('Specular'),
  SpecularExponent: l10n.t('Specular exponent'),
  BumpScale: l10n.t('Bump scale'),
  AmbientColor: l10n.t('Ambient'),
};

const toHex = (values: readonly number[]) =>
  `#${values.slice(0, 3).map((value) => Math.round(Math.min(Math.max(value, 0), 1) * 255).toString(16).padStart(2, '0')).join('')}`;

const fromHex = (hex: string): number[] => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);

export const createMaterialValues = (events: MaterialValuesEvents): MaterialValuesList => {
  const list = element('div', undefined, 'materials');

  const fieldControl = (material: MaterialValues, field: MaterialValueField, id: string): HTMLElement[] => {
    const input = element('input');
    const label = element('label', FIELD_NAMES[field.name] ?? field.name);

    input.id = id;
    label.htmlFor = id;
    if (field.kind === 'colour') {
      input.type = 'color';
      input.value = toHex(field.values);
    } else {
      input.type = 'number';
      input.step = 'any';
      input.value = String(field.values[0]);
    }
    const read = (): number[] | undefined => {
      if (field.kind === 'colour') {
        return fromHex(input.value);
      }
      const value = Number.parseFloat(input.value);

      return Number.isFinite(value) ? [value] : undefined;
    };

    input.oninput = () => {
      const values = read();

      if (values) {
        applyMaterialValue(material, field, values);
        events.onPreview();
      }
    };
    input.onchange = () => {
      const values = read();

      if (values) {
        applyMaterialValue(material, field, values);
        events.onPreview();
        events.onCommit(material, field);
      }
    };
    return [label, input];
  };

  return {
    list,
    show: (meshes) => {
      const materials = listMaterialValues(meshes);

      list.replaceChildren(
        ...materials.map((material) => {
          const row = element('details', undefined, 'material');
          const fields = element('div', undefined, 'edges');
          const kind = material.table === 'fx' ? l10n.t('shader') : l10n.t('vertex');

          const box = element('div', undefined, 'mapper-stage');
          material.fields.forEach((field) =>
            fields.append(...fieldControl(material, field, `value-${material.mesh}-${material.table}-${material.material}-${field.name}`)),
          );
          box.append(element('span', l10n.t('Values ({0})', kind)), fields);
          row.dataset.material = `${material.mesh}#${material.material}`;
          row.append(element('summary', `${material.mesh} #${material.material + 1}`), box);
          return row;
        }),
      );
      return materials.length;
    },
  };
};
