import { GLTF_COMPONENT_SIZE, GLTF_TYPE_WIDTH } from './gltfDocument';
import type { GltfFile } from './gltfDocument';
import { l10n } from '../../core/l10n';

export interface GltfAccessorValues {
  values: Float64Array;
  width: number;
  count: number;
}

const readComponent = (view: DataView, at: number, componentType: number, normalized: boolean): number => {
  switch (componentType) {
    case 5120: {
      const value = view.getInt8(at);

      return normalized ? Math.max(value / 127, -1) : value;
    }
    case 5121: {
      const value = view.getUint8(at);

      return normalized ? value / 255 : value;
    }
    case 5122: {
      const value = view.getInt16(at, true);

      return normalized ? Math.max(value / 32767, -1) : value;
    }
    case 5123: {
      const value = view.getUint16(at, true);

      return normalized ? value / 65535 : value;
    }
    case 5125:
      return view.getUint32(at, true);
    default:
      return view.getFloat32(at, true);
  }
};

export const readGltfAccessor = ({ document, binary }: GltfFile, index: unknown): GltfAccessorValues => {
  const accessor = typeof index === 'number' && Number.isInteger(index) ? document.accessors[index] : undefined;

  if (!accessor) {
    throw new Error(l10n.t('accessor {0} does not exist', String(index)));
  }
  const width = GLTF_TYPE_WIDTH[accessor.type];
  const size = GLTF_COMPONENT_SIZE[accessor.componentType];
  const { count } = accessor;

  if (!width || !size) {
    throw new Error(l10n.t('accessor {0} has an unknown type', index));
  }
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(l10n.t('accessor {0} has no whole count', index));
  }
  if ('sparse' in accessor) {
    throw new Error(l10n.t('accessor {0} is sparse, which bigFS does not read', index));
  }
  if (accessor.bufferView === undefined) {
    if (count * width > binary.length + 1024 * 1024) {
      throw new Error(l10n.t('accessor {0} has no data and too large a count', index));
    }
    return { values: new Float64Array(count * width), width, count };
  }
  const bufferView = Number.isInteger(accessor.bufferView) ? document.bufferViews[accessor.bufferView] : undefined;

  if (!bufferView || bufferView.buffer !== 0) {
    throw new Error(l10n.t('accessor {0} refers to a buffer view that is not in the first buffer', index));
  }
  const viewOffset = bufferView.byteOffset ?? 0;
  const viewLength = bufferView.byteLength;
  const offset = accessor.byteOffset ?? 0;
  const element = width * size;
  const stride = bufferView.byteStride ?? element;

  if (
    ![viewOffset, viewLength, offset, stride].every((value) => Number.isInteger(value) && value >= 0) ||
    viewOffset + viewLength > binary.length
  ) {
    throw new Error(l10n.t('buffer view {0} lies outside the binary', accessor.bufferView));
  }
  if (stride < element || (count > 0 && offset + (count - 1) * stride + element > viewLength)) {
    throw new Error(l10n.t('accessor {0} reads past its buffer view', index));
  }
  const view = new DataView(binary.buffer, binary.byteOffset + viewOffset, viewLength);
  const values = new Float64Array(count * width);
  const normalized = accessor.normalized === true;

  for (let item = 0; item < count; item++) {
    for (let component = 0; component < width; component++) {
      values[item * width + component] = readComponent(view, offset + item * stride + component * size, accessor.componentType, normalized);
    }
  }
  return { values, width, count };
};

const SPARE_VALUES = 1 << 20;

export type GltfAccessorReader = (index: unknown) => GltfAccessorValues;

export const createGltfAccessorReader = (file: GltfFile, maxValues = file.binary.length + SPARE_VALUES): GltfAccessorReader => {
  const read = new Map<number, GltfAccessorValues>();
  let left = maxValues;

  return (index) => {
    const known = typeof index === 'number' ? read.get(index) : undefined;

    if (known) {
      return known;
    }
    const accessor = typeof index === 'number' && Number.isInteger(index) ? file.document.accessors[index] : undefined;
    const size = accessor && Number.isInteger(accessor.count) ? accessor.count * (GLTF_TYPE_WIDTH[accessor.type] ?? 0) : 0;

    if (size > left) {
      throw new Error(l10n.t('its accessors hold more than {0} numbers, more than the file\'s bytes can', maxValues));
    }
    const values = readGltfAccessor(file, index);

    left -= values.values.length;
    read.set(index as number, values);
    return values;
  };
};
