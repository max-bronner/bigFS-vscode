import { GLTF_COMPONENT } from './gltfDocument';
import type { GltfDocument } from './gltfDocument';

export interface GltfBuilder {
  document: GltfDocument;
  addFloats(values: ArrayLike<number>, type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT4', withBounds?: boolean): number;
  addIntegers(values: ArrayLike<number>, type: 'SCALAR' | 'VEC4', target?: number): number;
  addNormalizedBytes(values: ArrayLike<number>, type: 'VEC4'): number;
  writeGlb(): Uint8Array;
}

const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 } as const;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

export const createGltfBuilder = (generator: string): GltfBuilder => {
  const parts: Uint8Array[] = [];
  let length = 0;
  const document: GltfDocument = {
    asset: { version: '2.0', generator },
    scenes: [],
    nodes: [],
    meshes: [],
    skins: [],
    animations: [],
    materials: [],
    textures: [],
    images: [],
    samplers: [],
    accessors: [],
    bufferViews: [],
    buffers: [],
  };
  const addView = (bytes: Uint8Array, target?: number) => {
    const padding = (4 - (length % 4)) % 4;

    if (padding) {
      parts.push(new Uint8Array(padding));
      length += padding;
    }
    parts.push(bytes);
    document.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, ...(target ? { target } : {}) });
    length += bytes.length;
    return document.bufferViews.length - 1;
  };
  const addAccessor = (view: number, componentType: number, count: number, type: string, extra: Record<string, unknown> = {}) => {
    document.accessors.push({ bufferView: view, componentType, count, type, ...extra });
    return document.accessors.length - 1;
  };

  return {
    document,
    addFloats: (values, type, withBounds = false) => {
      const floats = Float32Array.from(values);
      const width = WIDTH[type];
      const count = floats.length / width;
      const extra: Record<string, unknown> = {};

      if (withBounds && count) {
        const min = Array.from({ length: width }, () => Infinity);
        const max = Array.from({ length: width }, () => -Infinity);

        floats.forEach((value, at) => {
          min[at % width] = Math.min(min[at % width], value);
          max[at % width] = Math.max(max[at % width], value);
        });
        extra.min = min;
        extra.max = max;
      }
      const view = addView(new Uint8Array(floats.buffer), type === 'MAT4' || type === 'SCALAR' ? undefined : ARRAY_BUFFER);

      return addAccessor(view, GLTF_COMPONENT.FLOAT, count, type, extra);
    },
    addIntegers: (values, type, target) => {
      let largest = 0;

      for (let at = 0; at < values.length; at++) {
        largest = Math.max(largest, values[at]);
      }
      const isIndices = target === ELEMENT_ARRAY_BUFFER;
      const data =
        largest < 256 && !isIndices ? Uint8Array.from(values) : largest < 65536 ? Uint16Array.from(values) : Uint32Array.from(values);
      const componentType =
        data instanceof Uint8Array ? GLTF_COMPONENT.UNSIGNED_BYTE : data instanceof Uint16Array ? GLTF_COMPONENT.UNSIGNED_SHORT : GLTF_COMPONENT.UNSIGNED_INT;
      const view = addView(new Uint8Array(data.buffer), target ?? ARRAY_BUFFER);

      return addAccessor(view, componentType, values.length / WIDTH[type], type);
    },
    addNormalizedBytes: (values, type) => {
      const view = addView(Uint8Array.from(values), ARRAY_BUFFER);

      return addAccessor(view, GLTF_COMPONENT.UNSIGNED_BYTE, values.length / WIDTH[type], type, { normalized: true });
    },
    writeGlb: () => {
      const binary = new Uint8Array(length + ((4 - (length % 4)) % 4));
      let at = 0;

      for (const part of parts) {
        binary.set(part, at);
        at += part.length;
      }
      const written: GltfDocument = { ...document, buffers: binary.length ? [{ byteLength: binary.length }] : [] };
      const json = JSON.stringify(written, (_key, value: unknown) => (Array.isArray(value) && !value.length ? undefined : value));
      const jsonBytes = new TextEncoder().encode(json);
      const jsonPadded = new Uint8Array(jsonBytes.length + ((4 - (jsonBytes.length % 4)) % 4)).fill(0x20);

      jsonPadded.set(jsonBytes);
      const total = 12 + 8 + jsonPadded.length + (binary.length ? 8 + binary.length : 0);
      const out = new Uint8Array(total);
      const view = new DataView(out.buffer);

      view.setUint32(0, 0x46546c67, true);
      view.setUint32(4, 2, true);
      view.setUint32(8, total, true);
      view.setUint32(12, jsonPadded.length, true);
      view.setUint32(16, 0x4e4f534a, true);
      out.set(jsonPadded, 20);
      if (binary.length) {
        const binAt = 20 + jsonPadded.length;

        view.setUint32(binAt, binary.length, true);
        view.setUint32(binAt + 4, 0x004e4942, true);
        out.set(binary, binAt + 8);
      }
      return out;
    },
  };
};

export const GLTF_INDEX_TARGET = ELEMENT_ARRAY_BUFFER;
