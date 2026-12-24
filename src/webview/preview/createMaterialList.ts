import type { SceneMesh } from '../../formats/w3d/w3dScene';
import { UV_MAPPER, createUvMapper } from '../../formats/w3d/w3dUvMapper';
import type { W3dUvMapper } from '../../formats/w3d/w3dUvMapper';
import { listMapperArguments } from '../../formats/w3d/writeUvMapper';
import { l10n } from '../../core/l10n';
import { element } from '../shared/element';
import { applyMaterialMapper, hasActiveMapper, listMaterialMappers } from './listMaterialMappers';
import type { MaterialMappers } from './listMaterialMappers';

export interface MaterialList {
  list: HTMLElement;
  show(meshes: readonly SceneMesh[]): number;
}

export interface MaterialListEvents {
  onPreview(): void;
  onCommit(material: MaterialMappers, stage: 0 | 1, mapper: W3dUvMapper): void;
}

const MAPPER_NAMES: [number, string][] = [
  [UV_MAPPER.UV, l10n.t('Stored coordinates')],
  [UV_MAPPER.LINEAR_OFFSET, l10n.t('Scroll')],
  [UV_MAPPER.ROTATE, l10n.t('Rotate')],
  [UV_MAPPER.SINE_LINEAR_OFFSET, l10n.t('Sway (sine)')],
  [UV_MAPPER.STEP_LINEAR_OFFSET, l10n.t('Step scroll')],
  [UV_MAPPER.GRID, l10n.t('Flipbook (grid)')],
  [UV_MAPPER.RANDOM, l10n.t('Random jitter')],
  [UV_MAPPER.SCALE, l10n.t('Scale')],
  [UV_MAPPER.SCREEN, l10n.t('Screen space')],
  [UV_MAPPER.ENVIRONMENT, l10n.t('Environment')],
  [UV_MAPPER.CHEAP_ENVIRONMENT, l10n.t('Cheap environment')],
  [UV_MAPPER.WS_CLASSIC_ENVIRONMENT, l10n.t('World classic environment')],
  [UV_MAPPER.WS_ENVIRONMENT, l10n.t('World environment')],
  [UV_MAPPER.BUMP_ENVIRONMENT, l10n.t('Bump environment')],
];

const FIELD_NAMES: Partial<Record<keyof W3dUvMapper, string>> = {
  uPerSecond: l10n.t('U per second'),
  vPerSecond: l10n.t('V per second'),
  uScale: l10n.t('U scale'),
  vScale: l10n.t('V scale'),
  speed: l10n.t('Turns per second'),
  uCenter: l10n.t('U centre'),
  vCenter: l10n.t('V centre'),
  uAmplitude: l10n.t('U amplitude'),
  uFrequency: l10n.t('U frequency'),
  uPhase: l10n.t('U phase'),
  vAmplitude: l10n.t('V amplitude'),
  vFrequency: l10n.t('V frequency'),
  vPhase: l10n.t('V phase'),
  fps: l10n.t('Frames per second'),
  log2Width: l10n.t('Sheet width (log2)'),
  last: l10n.t('Last cell (0 for all)'),
  offset: l10n.t('First cell'),
  bumpRotation: l10n.t('Bump turns per second'),
  bumpScale: l10n.t('Bump scale'),
  uStep: l10n.t('U per step'),
  vStep: l10n.t('V per step'),
  stepsPerSecond: l10n.t('Steps per second'),
};

const readValues = (mapper: W3dUvMapper): Record<string, number> =>
  Object.fromEntries(listMapperArguments(mapper.type).map(([, field]) => [field, mapper[field] as number]));

export const createMaterialList = (events: MaterialListEvents): MaterialList => {
  const list = element('div', undefined, 'materials');

  const stageControls = (material: MaterialMappers, stage: 0 | 1): HTMLElement => {
    const box = element('div', undefined, 'mapper-stage');
    const picker = element('select');
    const fields = element('div', undefined, 'edges');
    const knownType = MAPPER_NAMES.some(([type]) => type === material.mappers[stage].type);

    picker.setAttribute('aria-label', l10n.t('Texture stage {0} motion', stage + 1));
    for (const [type, name] of MAPPER_NAMES) {
      picker.append(new Option(name, String(type), false, type === material.mappers[stage].type));
    }
    if (!knownType) {
      picker.append(new Option(l10n.t('Mapper 0x{0}', material.mappers[stage].type.toString(16)), String(material.mappers[stage].type), false, true));
    }
    const draw = (mapper: W3dUvMapper) => {
      fields.replaceChildren();
      for (const [, field] of listMapperArguments(mapper.type)) {
        const input = element('input');
        const label = element('label', FIELD_NAMES[field] ?? field);

        input.type = 'number';
        input.step = 'any';
        input.value = String(mapper[field]);
        input.id = `mapper-${material.mesh}-${material.material}-${stage}-${field}`;
        input.dataset.field = field;
        label.htmlFor = input.id;
        input.oninput = () => preview();
        input.onchange = () => commit();
        fields.append(label, input);
      }
    };
    const read = (): W3dUvMapper => {
      const values: Record<string, number> = {};

      for (const input of fields.querySelectorAll('input')) {
        const field = input.dataset.field ?? '';
        const value = Number.parseFloat(input.value);

        if (Number.isFinite(value)) {
          values[field] = value;
        }
      }
      return createUvMapper(Number(picker.value), { ...readValues(material.mappers[stage]), ...values });
    };
    const preview = () => {
      applyMaterialMapper(material, stage, read());
      events.onPreview();
    };
    const commit = () => events.onCommit(material, stage, read());

    picker.onchange = () => {
      const mapper = createUvMapper(Number(picker.value));

      applyMaterialMapper(material, stage, mapper);
      draw(mapper);
      events.onPreview();
      events.onCommit(material, stage, mapper);
    };
    draw(material.mappers[stage]);
    box.append(element('span', l10n.t('Stage {0}', stage + 1)), picker, fields);
    return box;
  };

  return {
    list,
    show: (meshes) => {
      const materials = listMaterialMappers(meshes);

      list.replaceChildren(
        ...materials.map((material) => {
          const row = element('details', undefined, 'material');
          const summary = element('summary', `${material.mesh} #${material.material + 1}`);

          row.dataset.material = `${material.mesh}#${material.material}`;
          row.open = hasActiveMapper(material) && materials.length <= 6;
          row.append(summary, stageControls(material, 0), stageControls(material, 1));
          return row;
        }),
      );
      return materials.length;
    },
  };
};
