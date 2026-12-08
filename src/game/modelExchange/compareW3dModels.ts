import { isSameBytes } from '../../core/isSameBytes';
import { getW3dChunkName, isKnownW3dChunk, W3D_CHUNK } from '../../formats/w3d/w3dChunkIds';
import { readName } from '../../formats/w3d/w3dChunks';
import { findW3dChunks, findW3dPayload, walkW3dChunks, writeW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import type { W3dChunkNode } from '../../formats/w3d/w3dChunkTree';
import { readW3dNameFields, readW3dObjectName, readW3dPivots, readW3dSubObjects } from '../../formats/w3d/w3dChunkNames';
import type { W3dFieldName, W3dPivotRecord } from '../../formats/w3d/w3dChunkNames';
import { l10n } from '../../core/l10n';

export type W3dObjectKind =
  | 'mesh'
  | 'hierarchy'
  | 'animation'
  | 'hlod'
  | 'emitter'
  | 'aggregate'
  | 'box'
  | 'other';

export type W3dChange = 'added' | 'removed' | 'changed';

export interface W3dObjectChange {
  kind: W3dObjectKind;
  name: string;
  change: W3dChange;
  chunks: string[];
}

export interface W3dPivotChange {
  name: string;
  change: W3dChange | 'renamed';
  renamedTo?: string;
  details: string[];
}

export interface W3dSubObjectChange {
  name: string;
  array: string;
  change: W3dChange;
  boneBefore?: string;
  boneAfter?: string;
}

export interface W3dChunkLoss {
  id: number;
  chunk: string;
  isKnown: boolean;
  before: number;
  after: number;
  owners: string[];
}

export interface W3dFlagChange {
  mesh: string;
  flag: string;
  before: boolean;
  after: boolean;
}


export interface W3dGeometryTypeChange {
  mesh: string;
  before: string;
  after: string;
}

export interface W3dMaterialChange {
  mesh: string;
  detail: string;
}

export type W3dAnimationCodec = 'uncompressed' | 'time-coded' | 'adaptive-delta' | 'morph' | `flavor ${number}`;

export interface W3dCodecChange {
  animation: string;
  before: W3dAnimationCodec;
  after: W3dAnimationCodec;
}

export interface W3dLongName {
  owner: string;
  name: string;
  fieldLength: number;
}

export interface W3dMissingReference {
  name: string;
  was: 'bone' | 'sub-object' | 'mesh';
}

export interface W3dComparisonContext {
  names?: readonly string[];
}

export interface W3dModelComparison {
  isIdentical: boolean;
  objects: W3dObjectChange[];
  pivots: W3dPivotChange[];
  subObjects: W3dSubObjectChange[];
  lostChunks: W3dChunkLoss[];
  meshFlags: W3dFlagChange[];
  geometryTypes: W3dGeometryTypeChange[];
  materials: W3dMaterialChange[];
  codecs: W3dCodecChange[];
  longNames: W3dLongName[];
  missingReferences: W3dMissingReference[];
}

const OBJECT_KINDS = new Map<number, W3dObjectKind>([
  [W3D_CHUNK.MESH, 'mesh'],
  [W3D_CHUNK.HIERARCHY, 'hierarchy'],
  [W3D_CHUNK.ANIMATION, 'animation'],
  [W3D_CHUNK.COMPRESSED_ANIMATION, 'animation'],
  [W3D_CHUNK.MORPH_ANIMATION, 'animation'],
  [W3D_CHUNK.HLOD, 'hlod'],
  [W3D_CHUNK.EMITTER, 'emitter'],
  [W3D_CHUNK.AGGREGATE, 'aggregate'],
  [W3D_CHUNK.BOX, 'box'],
]);

const MESH_FLAGS: readonly { flag: string; bit: number }[] = [
  { flag: 'HIDDEN', bit: 0x00001000 },
  { flag: 'TWO_SIDED', bit: 0x00002000 },
  { flag: 'CAST_SHADOW', bit: 0x00008000 },
];

const GEOMETRY_TYPE_MASK = 0x00ff0000;
const GEOMETRY_TYPE_SHIFT = 16;

const GEOMETRY_TYPES = ['normal', 'camera-aligned', 'skin', 'shadow', 'AABox', 'OBBox', 'camera-oriented', 'camera-Z-oriented'];

const readGeometryType = (attributes: number): string => {
  const type = (attributes & GEOMETRY_TYPE_MASK) >>> GEOMETRY_TYPE_SHIFT;

  return GEOMETRY_TYPES[type] ?? l10n.t('type {0}', type);
};

interface ModelObject {
  key: string;
  kind: W3dObjectKind;
  name: string;
  chunk: W3dChunkNode;
}

const listObjects = (chunks: readonly W3dChunkNode[]): ModelObject[] => {
  const seen = new Map<string, number>();

  return chunks.map((chunk) => {
    const kind = OBJECT_KINDS.get(chunk.id) ?? 'other';
    const name = readW3dObjectName(chunk) || getW3dChunkName(chunk.id);
    const base = `${kind}:${name.toLowerCase()}`;
    const count = seen.get(base) ?? 0;

    seen.set(base, count + 1);

    return { key: count ? `${base}#${count}` : base, kind, name: count ? `${name} #${count + 1}` : name, chunk };
  });
};

const countIds = (chunks: readonly W3dChunkNode[]): Map<number, number> => {
  const counts = new Map<number, number>();

  walkW3dChunks(chunks, (chunk) => counts.set(chunk.id, (counts.get(chunk.id) ?? 0) + 1));

  return counts;
};

const listChangedChildren = (before: W3dChunkNode, after: W3dChunkNode): string[] => {
  const children = (chunk: W3dChunkNode) => (chunk.isContainer ? chunk.children : []);
  const ids = [...new Set([...children(before), ...children(after)].map((child) => child.id))];

  if (before.id !== after.id) {
    return [l10n.t('stored as {0}, now {1}', getW3dChunkName(before.id), getW3dChunkName(after.id))];
  }

  return ids
    .filter(
      (id) =>
        !isSameBytes(
          writeW3dChunkTree(children(before).filter((child) => child.id === id)),
          writeW3dChunkTree(children(after).filter((child) => child.id === id)),
        ),
    )
    .map(getW3dChunkName);
};

const readCodec = (chunk: W3dChunkNode): W3dAnimationCodec | undefined => {
  if (chunk.id === W3D_CHUNK.ANIMATION) {
    return 'uncompressed';
  }
  if (chunk.id === W3D_CHUNK.MORPH_ANIMATION) {
    return 'morph';
  }
  const header = findW3dPayload([chunk], [W3D_CHUNK.COMPRESSED_ANIMATION, W3D_CHUNK.COMPRESSED_ANIMATION_HEADER]);

  if (chunk.id !== W3D_CHUNK.COMPRESSED_ANIMATION || !header || header.length < 44) {
    return undefined;
  }
  const flavor = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint16(42, true);

  return flavor === 0 ? 'time-coded' : flavor === 1 ? 'adaptive-delta' : `flavor ${flavor}`;
};

const readAttributes = (mesh: W3dChunkNode): number | undefined => {
  const header = findW3dPayload([mesh], [W3D_CHUNK.MESH, W3D_CHUNK.MESH_HEADER3]);

  return header && header.length >= 8
    ? new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(4, true)
    : undefined;
};

const compareFlags = (name: string, before: W3dChunkNode, after: W3dChunkNode): W3dFlagChange[] => {
  const was = readAttributes(before);
  const now = readAttributes(after);

  if (was === undefined || now === undefined) {
    return [];
  }

  return MESH_FLAGS.filter(({ bit }) => (was & bit) !== (now & bit)).map(({ flag, bit }) => ({
    mesh: name,
    flag,
    before: (was & bit) !== 0,
    after: (now & bit) !== 0,
  }));
};

const compareGeometryTypes = (name: string, before: W3dChunkNode, after: W3dChunkNode): W3dGeometryTypeChange[] => {
  const was = readAttributes(before);
  const now = readAttributes(after);

  if (was === undefined || now === undefined || readGeometryType(was) === readGeometryType(now)) {
    return [];
  }
  return [{ mesh: name, before: readGeometryType(was), after: readGeometryType(now) }];
};

const readNames = (mesh: W3dChunkNode, path: readonly number[], at: number, length: number): string[] =>
  findW3dChunks([mesh], [W3D_CHUNK.MESH, ...path]).flatMap((chunk) =>
    chunk.isContainer ? [] : [readName(chunk.payload, at, length)],
  );

const describeNameLists = (what: string, before: readonly string[], after: readonly string[]): string[] => {
  const lower = (names: readonly string[]) => new Set(names.map((name) => name.toLowerCase()));
  const was = lower(before);
  const now = lower(after);

  return [
    ...before.filter((name) => !now.has(name.toLowerCase())).map((name) => l10n.t('{0} {1} removed', what, name)),
    ...after.filter((name) => !was.has(name.toLowerCase())).map((name) => l10n.t('{0} {1} added', what, name)),
  ];
};

const describeChangedEntries = (
  what: string,
  before: readonly W3dChunkNode[],
  after: readonly W3dChunkNode[],
  nameOf?: (chunk: W3dChunkNode) => string,
): string[] =>
  before.flatMap((chunk, index) => {
    const other = after[index];
    const name = nameOf?.(chunk);

    return other && !isSameBytes(writeW3dChunkTree([chunk]), writeW3dChunkTree([other]))
      ? [l10n.t('{0} {1}{2} changed', what, index, name ? ` (${name})` : '')]
      : [];
  });

const compareMaterials = (mesh: string, before: W3dChunkNode, after: W3dChunkNode): W3dMaterialChange[] => {
  const children = (chunk: W3dChunkNode, path: readonly number[]) => findW3dChunks([chunk], [W3D_CHUNK.MESH, ...path]);
  const textures = [W3D_CHUNK.TEXTURES, W3D_CHUNK.TEXTURE, W3D_CHUNK.TEXTURE_NAME];
  const vertexMaterials = [W3D_CHUNK.VERTEX_MATERIALS, W3D_CHUNK.VERTEX_MATERIAL];
  const shaderMaterials = [W3D_CHUNK.SHADER_MATERIALS, W3D_CHUNK.SHADER_MATERIAL];
  const vertexMaterialName = (chunk: W3dChunkNode) => {
    const name = findW3dPayload([chunk], [W3D_CHUNK.VERTEX_MATERIAL, W3D_CHUNK.VERTEX_MATERIAL_NAME]);

    return name ? readName(name, 0, name.length) : '';
  };
  const shaderMaterialName = (chunk: W3dChunkNode) => {
    const header = findW3dPayload([chunk], [W3D_CHUNK.SHADER_MATERIAL, W3D_CHUNK.SHADER_MATERIAL_HEADER]);

    return header ? readName(header, 1, 32) : '';
  };
  const passesBefore = children(before, [W3D_CHUNK.MATERIAL_PASS]);
  const passesAfter = children(after, [W3D_CHUNK.MATERIAL_PASS]);
  const isSameChunks = (path: readonly number[]) =>
    isSameBytes(writeW3dChunkTree(children(before, path)), writeW3dChunkTree(children(after, path)));
  const details = [
    ...describeNameLists('texture', readNames(before, textures, 0, Infinity), readNames(after, textures, 0, Infinity)),
    ...describeNameLists(
      l10n.t('vertex material'),
      children(before, vertexMaterials).map(vertexMaterialName),
      children(after, vertexMaterials).map(vertexMaterialName),
    ),
    ...describeChangedEntries(l10n.t('vertex material'), children(before, vertexMaterials), children(after, vertexMaterials), vertexMaterialName),
    ...describeNameLists(
      l10n.t('shader material'),
      children(before, shaderMaterials).map(shaderMaterialName),
      children(after, shaderMaterials).map(shaderMaterialName),
    ),
    ...describeChangedEntries(l10n.t('shader material'), children(before, shaderMaterials), children(after, shaderMaterials), shaderMaterialName),
    ...(isSameChunks([W3D_CHUNK.SHADERS]) ? [] : [l10n.t('shaders changed')]),
    ...(passesBefore.length === passesAfter.length
      ? describeChangedEntries(l10n.t('material pass'), passesBefore, passesAfter)
      : [l10n.t('material passes {0} -> {1}', passesBefore.length, passesAfter.length)]),
  ];

  return details.map((detail) => ({ mesh, detail }));
};

const listPivots = (chunks: readonly W3dChunkNode[]): W3dPivotRecord[] =>
  chunks.filter((chunk) => chunk.id === W3D_CHUNK.HIERARCHY).flatMap(readW3dPivots);

const NO_PARENT = -1;

const parentOf = (pivots: readonly W3dPivotRecord[], pivot: W3dPivotRecord): number =>
  pivot.parent < pivots.length ? pivot.parent : NO_PARENT;

const pairPivots = (was: readonly W3dPivotRecord[], now: readonly W3dPivotRecord[]): Map<number, number> => {
  const nowByName = new Map(now.map((pivot, index) => [pivot.name.toLowerCase(), index]));
  const wasNames = new Set(was.map((pivot) => pivot.name.toLowerCase()));
  const pairs = new Map<number, number>([[NO_PARENT, NO_PARENT]]);

  was.forEach((pivot, index) => {
    const byName = nowByName.get(pivot.name.toLowerCase());

    if (byName !== undefined) {
      pairs.set(index, byName);
    }
  });
  was.forEach((pivot, index) => {
    const other = now[index];

    if (
      !pairs.has(index) &&
      other &&
      !wasNames.has(other.name.toLowerCase()) &&
      pairs.get(parentOf(was, pivot)) === parentOf(now, other) &&
      isSameBytes(other.placement.subarray(4), pivot.placement.subarray(4))
    ) {
      pairs.set(index, index);
    }
  });
  pairs.delete(NO_PARENT);

  return pairs;
};

const comparePivots = (
  was: readonly W3dPivotRecord[],
  now: readonly W3dPivotRecord[],
  pairs: ReadonlyMap<number, number>,
): W3dPivotChange[] => {
  const paired = new Set(pairs.values());
  const nameAt = (pivots: readonly W3dPivotRecord[], index: number) => pivots[index]?.name ?? 'none';

  return [
    ...was.flatMap((pivot, index): W3dPivotChange[] => {
      const otherIndex = pairs.get(index);

      if (otherIndex === undefined) {
        return [{ name: pivot.name, change: 'removed', details: [] }];
      }
      const other = now[otherIndex];

      if (other.name.toLowerCase() !== pivot.name.toLowerCase()) {
        return [{ name: pivot.name, change: 'renamed', renamedTo: other.name, details: [] }];
      }
      const parent = parentOf(was, pivot);
      const parentPair = parent === NO_PARENT ? NO_PARENT : pairs.get(parent);
      const details = [
        ...(parentPair === parentOf(now, other) ? [] : [l10n.t('parent {0} -> {1}', nameAt(was, parent), nameAt(now, parentOf(now, other)))]),
        ...(isSameBytes(pivot.placement.subarray(4), other.placement.subarray(4)) ? [] : [l10n.t('placement changed')]),
      ];

      return details.length ? [{ name: pivot.name, change: 'changed', details }] : [];
    }),
    ...now
      .filter((_, index) => !paired.has(index))
      .map((pivot): W3dPivotChange => ({ name: pivot.name, change: 'added', details: [] })),
  ];
};

const compareSubObjects = (
  before: readonly W3dChunkNode[],
  after: readonly W3dChunkNode[],
  pivotPairs: ReadonlyMap<number, number>,
): W3dSubObjectChange[] => {
  const recordsOf = (chunks: readonly W3dChunkNode[]) => {
    const pivots = listPivots(chunks);

    return new Map(
      chunks
        .filter((chunk) => chunk.id === W3D_CHUNK.HLOD)
        .flatMap(readW3dSubObjects)
        .map((record) => [
          `${record.array}:${record.name.toLowerCase()}`,
          { ...record, bone: pivots[record.boneIndex]?.name ?? `#${record.boneIndex}` },
        ]),
    );
  };
  const was = recordsOf(before);
  const now = recordsOf(after);

  return [
    ...[...was].flatMap(([key, record]): W3dSubObjectChange[] => {
      const other = now.get(key);

      if (!other) {
        return [{ name: record.name, array: record.array, change: 'removed', boneBefore: record.bone }];
      }

      return other.bone.toLowerCase() === record.bone.toLowerCase() || pivotPairs.get(record.boneIndex) === other.boneIndex
        ? []
        : [{ name: record.name, array: record.array, change: 'changed', boneBefore: record.bone, boneAfter: other.bone }];
    }),
    ...[...now]
      .filter(([key]) => !was.has(key))
      .map(([, record]): W3dSubObjectChange => ({ name: record.name, array: record.array, change: 'added', boneAfter: record.bone })),
  ];
};

const compareChunkCounts = (before: readonly ModelObject[], after: readonly ModelObject[]): W3dChunkLoss[] => {
  const totalBefore = countIds(before.map((object) => object.chunk));
  const totalAfter = countIds(after.map((object) => object.chunk));
  const countsAfter = new Map(after.map((object) => [object.key, countIds([object.chunk])]));
  const owners = before.map((object) => ({
    name: object.name,
    before: countIds([object.chunk]),
    after: countsAfter.get(object.key) ?? new Map<number, number>(),
  }));

  return [...totalBefore]
    .filter(([id, count]) => (totalAfter.get(id) ?? 0) < count)
    .map(([id, count]) => ({
      id,
      chunk: getW3dChunkName(id),
      isKnown: isKnownW3dChunk(id),
      before: count,
      after: totalAfter.get(id) ?? 0,
      owners: owners
        .filter((owner) => (owner.before.get(id) ?? 0) > (owner.after.get(id) ?? 0))
        .map((owner) => owner.name),
    }));
};

const listNameFields = (
  objects: readonly ModelObject[],
  chunks: readonly W3dChunkNode[],
): { owner: string; field: W3dFieldName }[] => [
    ...objects.flatMap((object) => readW3dNameFields(object.chunk).map((field) => ({ owner: object.kind, field }))),
    ...listPivots(chunks).map((field) => ({ owner: 'pivot', field })),
    ...chunks
      .filter((chunk) => chunk.id === W3D_CHUNK.HLOD)
      .flatMap(readW3dSubObjects)
      .map((field) => ({ owner: 'sub-object', field })),
];

const findLongNames = (
  before: readonly ModelObject[],
  beforeChunks: readonly W3dChunkNode[],
  after: readonly ModelObject[],
  afterChunks: readonly W3dChunkNode[],
): W3dLongName[] => {
  const keyOf = (owner: string, name: string) => `${owner}:${name.toLowerCase()}`;
  const wasFull = new Set(
    listNameFields(before, beforeChunks)
      .filter(({ field }) => field.isFull)
      .map(({ owner, field }) => keyOf(owner, field.name)),
  );

  return listNameFields(after, afterChunks)
    .filter(({ owner, field }) => field.isFull && !wasFull.has(keyOf(owner, field.name)))
    .map(({ owner, field }) => ({ owner, name: field.name, fieldLength: field.fieldLength }));
};

const listAnswers = (objects: readonly ModelObject[], chunks: readonly W3dChunkNode[]) => {
  const answers = new Map<string, W3dMissingReference['was']>();
  const add = (name: string, was: W3dMissingReference['was']) => {
    if (name && !answers.has(name.toLowerCase())) {
      answers.set(name.toLowerCase(), was);
    }
  };
  const shortName = (name: string) => name.slice(name.lastIndexOf('.') + 1);

  listPivots(chunks).forEach((pivot) => add(pivot.name, 'bone'));
  chunks.filter((chunk) => chunk.id === W3D_CHUNK.HLOD).flatMap(readW3dSubObjects).forEach((record) => {
    add(record.name, 'sub-object');
    add(shortName(record.name), 'sub-object');
  });
  objects.filter((object) => object.kind === 'mesh').forEach((object) => {
    add(object.name, 'mesh');
    add(shortName(object.name), 'mesh');
  });

  return answers;
};

export const compareW3dModels = (
  before: readonly W3dChunkNode[],
  after: readonly W3dChunkNode[],
  context: W3dComparisonContext = {},
): W3dModelComparison => {
  const objectsBefore = listObjects(before);
  const objectsAfter = listObjects(after);
  const afterByKey = new Map(objectsAfter.map((object) => [object.key, object]));
  const beforeKeys = new Set(objectsBefore.map((object) => object.key));
  const matched = objectsBefore.flatMap((object) => {
    const other = afterByKey.get(object.key);

    return other ? [{ object, other }] : [];
  });
  const answersBefore = listAnswers(objectsBefore, before);
  const answersAfter = listAnswers(objectsAfter, after);
  const pivotsBefore = listPivots(before);
  const pivotsAfter = listPivots(after);
  const pivotPairs = pairPivots(pivotsBefore, pivotsAfter);

  return {
    isIdentical: isSameBytes(writeW3dChunkTree(before), writeW3dChunkTree(after)),
    objects: [
      ...objectsBefore
        .filter((object) => !afterByKey.has(object.key))
        .map((object): W3dObjectChange => ({ kind: object.kind, name: object.name, change: 'removed', chunks: [] })),
      ...matched.flatMap(({ object, other }): W3dObjectChange[] =>
        isSameBytes(writeW3dChunkTree([object.chunk]), writeW3dChunkTree([other.chunk]))
          ? []
          : [{ kind: object.kind, name: object.name, change: 'changed', chunks: listChangedChildren(object.chunk, other.chunk) }],
      ),
      ...objectsAfter
        .filter((object) => !beforeKeys.has(object.key))
        .map((object): W3dObjectChange => ({ kind: object.kind, name: object.name, change: 'added', chunks: [] })),
    ],
    pivots: comparePivots(pivotsBefore, pivotsAfter, pivotPairs),
    subObjects: compareSubObjects(before, after, pivotPairs),
    lostChunks: compareChunkCounts(objectsBefore, objectsAfter),
    meshFlags: matched
      .filter(({ object }) => object.kind === 'mesh')
      .flatMap(({ object, other }) => compareFlags(object.name, object.chunk, other.chunk)),
    geometryTypes: matched
      .filter(({ object }) => object.kind === 'mesh')
      .flatMap(({ object, other }) => compareGeometryTypes(object.name, object.chunk, other.chunk)),
    materials: matched
      .filter(({ object }) => object.kind === 'mesh')
      .flatMap(({ object, other }) => compareMaterials(object.name, object.chunk, other.chunk)),
    codecs: matched
      .filter(({ object }) => object.kind === 'animation')
      .flatMap(({ object, other }) => {
        const was = readCodec(object.chunk);
        const now = readCodec(other.chunk);

        return was && now && was !== now ? [{ animation: object.name, before: was, after: now }] : [];
      }),
    longNames: findLongNames(objectsBefore, before, objectsAfter, after),
    missingReferences: (context.names ?? []).flatMap((name) => {
      const was = answersBefore.get(name.toLowerCase());

      return was && !answersAfter.has(name.toLowerCase()) ? [{ name, was }] : [];
    }),
  };
};
