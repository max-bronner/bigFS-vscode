import { W3D_CHUNK } from "./w3dChunkIds";
import type { W3dChunkNode } from "./w3dChunkTree";
import { editW3dTableEntry } from "./editW3dTableEntry";
import { replaceW3dMesh } from "./replaceW3dMesh";
import { ARGUMENT_KEYS, UV_MAPPER, parseUvMapper } from "./w3dUvMapper";
import type { W3dUvMapper } from "./w3dUvMapper";

export interface W3dMapperTarget {
  container: string;
  mesh: string;
  material: number;
  stage: 0 | 1;
}

const MAPPER_ARGUMENTS: Record<number, [key: string, field: keyof W3dUvMapper][]> = {
  [UV_MAPPER.LINEAR_OFFSET]: [["UPerSec", "uPerSecond"], ["VPerSec", "vPerSecond"], ["UScale", "uScale"], ["VScale", "vScale"]],
  [UV_MAPPER.BUMP_ENVIRONMENT]: [
    ["BumpRotation", "bumpRotation"],
    ["BumpScale", "bumpScale"],
    ["UPerSec", "uPerSecond"],
    ["VPerSec", "vPerSecond"],
    ["UScale", "uScale"],
    ["VScale", "vScale"],
  ],
  [UV_MAPPER.SCALE]: [["UScale", "uScale"], ["VScale", "vScale"]],
  [UV_MAPPER.SCREEN]: [["UScale", "uScale"], ["VScale", "vScale"]],
  [UV_MAPPER.ROTATE]: [["Speed", "speed"], ["UCenter", "uCenter"], ["VCenter", "vCenter"], ["UScale", "uScale"], ["VScale", "vScale"]],
  [UV_MAPPER.SINE_LINEAR_OFFSET]: [
    ["UAmp", "uAmplitude"],
    ["UFreq", "uFrequency"],
    ["UPhase", "uPhase"],
    ["VAmp", "vAmplitude"],
    ["VFreq", "vFrequency"],
    ["VPhase", "vPhase"],
  ],
  [UV_MAPPER.GRID]: [["FPS", "fps"], ["Log2Width", "log2Width"], ["Last", "last"], ["Offset", "offset"]],
  [UV_MAPPER.STEP_LINEAR_OFFSET]: [["UStep", "uStep"], ["VStep", "vStep"], ["SPS", "stepsPerSecond"]],
  [UV_MAPPER.RANDOM]: [["FPS", "fps"], ["UPerSec", "uPerSecond"], ["VPerSec", "vPerSecond"]],
};

export const listMapperArguments = (type: number): readonly (readonly [key: string, field: keyof W3dUvMapper])[] =>
  MAPPER_ARGUMENTS[type] ?? [];

const LINE_END = "\r\n";
const MESH_ATTRIBUTES_FIELD = { stage0: 16, stage1: 8 };

export const formatUvMapperArgs = (mapper: W3dUvMapper, previous = ""): string => {
  const wanted = new Map(listMapperArguments(mapper.type).map(([key, field]) => [field, [key, mapper[field]] as const]));
  const lines: string[] = [];
  const written = new Set<keyof W3dUvMapper>();

  for (const line of previous.split(/\r?\n/)) {
    const at = line.indexOf("=");
    const field = at >= 0 ? ARGUMENT_KEYS[line.slice(0, at).trim()] : undefined;
    const entry = field && wanted.get(field);

    if (!field || !entry || written.has(field)) {
      continue;
    }
    const comment = line.indexOf(";", at);

    written.add(field);
    lines.push(`${line.slice(0, at + 1)}${entry[1]}${comment >= 0 ? line.slice(comment) : ""}`);
  }
  for (const [field, [key, value]] of wanted) {
    if (!written.has(field)) {
      lines.push(`${key}=${value}`);
    }
  }
  return lines.join(LINE_END);
};

const patchUvMapperArgs = (previous: string, current: W3dUvMapper, mapper: W3dUvMapper): string => {
  const changed = new Map(listMapperArguments(mapper.type).filter(([, field]) => mapper[field] !== current[field]));
  const parts = previous.split(/(\r?\n)/);
  const written = new Set<keyof W3dUvMapper>();

  for (let index = 0; index < parts.length; index += 2) {
    const line = parts[index];
    const at = line.indexOf("=");
    const field = at >= 0 ? ARGUMENT_KEYS[line.slice(0, at).trim()] : undefined;

    if (field && [...changed.values()].includes(field)) {
      const [, space, , tail] = /^(\s*)([^;]*?)(\s*(?:;.*)?)$/.exec(line.slice(at + 1)) ?? ["", "", "", ""];

      written.add(field);
      parts[index] = `${line.slice(0, at + 1)}${space}${mapper[field]}${tail}`;
    }
  }
  const missing = [...changed].filter(([, field]) => !written.has(field)).map(([key, field]) => `${key}=${mapper[field]}`);
  const lineEnd = /\r?\n/.exec(previous)?.[0] ?? LINE_END;
  const body = parts.join("");

  return missing.length ? [body.replace(/(\r?\n)+$/, ""), ...missing].filter((line) => line !== "").join(lineEnd) : body;
};

const encodeText = (text: string): Uint8Array => {
  const out = new Uint8Array(text.length + 1);

  for (let index = 0; index < text.length; index++) {
    out[index] = text.charCodeAt(index) & 0xff;
  }
  return out;
};

const decodeText = (bytes: Uint8Array): string => {
  const end = bytes.indexOf(0);

  return String.fromCharCode(...(end < 0 ? bytes : bytes.subarray(0, end)));
};

export type MapperSource = W3dUvMapper | ((current: W3dUvMapper) => W3dUvMapper);

const editMaterial = (
  children: readonly W3dChunkNode[],
  stage: 0 | 1,
  makeMapper: MapperSource,
  isMinimal: boolean,
): W3dChunkNode[] | undefined => {
  const info = children.find((child) => child.id === W3D_CHUNK.VERTEX_MATERIAL_INFO);

  if (!info || info.isContainer || info.payload.length < 4) {
    return undefined;
  }
  const argsId = stage === 0 ? W3D_CHUNK.VERTEX_MAPPER_ARGS0 : W3D_CHUNK.VERTEX_MAPPER_ARGS1;
  const shift = stage === 0 ? MESH_ATTRIBUTES_FIELD.stage0 : MESH_ATTRIBUTES_FIELD.stage1;
  const payload = Uint8Array.from(info.payload);
  const view = new DataView(payload.buffer);
  const attributes = view.getUint32(0, true);
  const existing = children.find((child) => child.id === argsId);
  const previous = existing && !existing.isContainer ? decodeText(existing.payload) : "";
  const current = parseUvMapper((attributes >>> shift) & 0xff, previous);
  const mapper = typeof makeMapper === "function" ? makeMapper(current) : makeMapper;

  view.setUint32(0, ((attributes & ~(0xff << shift)) | ((mapper.type & 0xff) << shift)) >>> 0, true);
  const text = isMinimal && mapper.type === current.type ? patchUvMapperArgs(previous, current, mapper) : formatUvMapperArgs(mapper, previous);
  const rest = children.filter((child) => child.id !== argsId).map((child) => (child === info ? { ...info, payload } : child));

  if (!listMapperArguments(mapper.type).length) {
    return rest;
  }
  if (isMinimal && existing && !existing.isContainer && text === previous) {
    return children.map((child) => (child === info ? { ...info, payload } : child));
  }
  const args: W3dChunkNode = {
    id: argsId,
    isContainer: false,
    payload: encodeText(text),
    ...(existing && !existing.isContainer && existing.hasContainerBit ? { hasContainerBit: true as const } : {}),
  };
  const after = rest.findIndex((child) => child.id > argsId);

  return after < 0 ? [...rest, args] : [...rest.slice(0, after), args, ...rest.slice(after)];
};

export const setW3dUvMapper = (
  chunks: readonly W3dChunkNode[],
  target: W3dMapperTarget,
  mapper: MapperSource,
  options: { isMinimal?: boolean } = {},
): W3dChunkNode[] | undefined => {
  return replaceW3dMesh(chunks, target.container, target.mesh, (mesh) =>
    editW3dTableEntry(mesh, W3D_CHUNK.VERTEX_MATERIALS, W3D_CHUNK.VERTEX_MATERIAL, target.material, (material) => {
      const edited = material.isContainer ? editMaterial(material.children, target.stage, mapper, !!options.isMinimal) : undefined;

      return edited && { ...material, children: edited };
    }),
  );
};
