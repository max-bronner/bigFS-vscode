import { readdir, stat } from 'fs/promises';
import path from 'path';
import { describeError } from '../../core/errors';
import { isSameBytes } from '../../core/isSameBytes';
import { encodeLikeTexture } from '../../formats/texture/encodeLikeTexture';
import { readW3dChunkTree } from '../../formats/w3d/w3dChunkTree';
import { compareW3dModels } from '../../game/modelExchange/compareW3dModels';
import { describeW3dComparison } from '../../game/modelExchange/describeW3dComparison';
import { findChangedTextures } from '../../game/modelExchange/findChangedTextures';
import type { TextureFile } from '../../game/modelExchange/findChangedTextures';
import { createReturnMemory, gltfToW3d, prepareGltfReturn } from '../../game/modelExchange/gltfToW3d';
import type { AnimationReturn, GltfReturnBase, GltfReturnResult, ReturnMemory } from '../../game/modelExchange/gltfToW3d';
import { planModelWrites } from '../../game/modelExchange/planModelWrites';
import type { ModelWriteTarget, PlannedModelWrite } from '../../game/modelExchange/planModelWrites';
import { decodeImage } from '../../node/decodeImage';
import { readBounded } from '../../node/readBounded';
import { getModelGamePath } from './prepareModelWork';
import type { ModelWork } from './prepareModelWork';
import { l10n } from '../../core/l10n';

export interface CurrentFile {
  content: Uint8Array | undefined;
}

export const createWrittenFiles = (
  findEdited: (file: string) => CurrentFile | undefined,
  readTarget: (gamePath: string) => Promise<Uint8Array | undefined>,
) => {
  const written = new Set<string>();

  return {
    readCurrent: async (file: string, gamePath: string): Promise<CurrentFile | undefined> =>
      findEdited(file) ?? (written.has(file) ? { content: await readTarget(gamePath) } : undefined),
    markWritten: (file: string) => void written.add(file),
  };
};

export interface ModelReturnSession {
  work: ModelWork;
  target: ModelWriteTarget;
  contextNames: PromiseLike<string[]> | string[];
  readCurrent(file: string, gamePath: string): Promise<CurrentFile | undefined>;
  write(files: { write: PlannedModelWrite; content: Uint8Array }[]): Promise<void>;
  hasFile(gamePath: string): Promise<boolean>;
}

export interface ModelReturnResult {
  written: PlannedModelWrite[];
  report: string;
  refusal?: string;
  needsFullExport?: boolean;
}

export interface PartialExport {
  sequence: number;
  unchanged: ReadonlyMap<string, number>;
}

const MAX_GLTF_BYTES = 512 * 1024 * 1024;
const MAX_IMAGE_BYTES = 128 * 1024 * 1024;
const IMAGE_FILE = /\.(dds|tga|png)$/i;

interface ReturnCache {
  base?: GltfReturnBase | { error: string };
  encoded: Map<string, { source: Uint8Array; content: Uint8Array; format: string }>;
  animations: Map<string, { sequence: number; made: AnimationReturn }>;
  images: Map<string, { size: number; mtimeMs: number; ctimeMs: number; bytes: Uint8Array }>;
  memory: ReturnMemory;
  last?: { bytes: Uint8Array; unchanged: Map<string, AnimationReturn | undefined>; converted: GltfReturnResult };
}

const caches = new WeakMap<ModelReturnSession, ReturnCache>();

const getCache = (session: ModelReturnSession): ReturnCache => {
  const known = caches.get(session);

  if (known) {
    return known;
  }
  const made: ReturnCache = { encoded: new Map(), animations: new Map(), images: new Map(), memory: createReturnMemory() };

  caches.set(session, made);
  return made;
};

const readSeparateBuffer = async (returned: string, bytes: Uint8Array): Promise<Map<string, Uint8Array>> => {
  const buffers = new Map<string, Uint8Array>();
  let uri: unknown;

  try {
    uri = (JSON.parse(new TextDecoder().decode(bytes)) as { buffers?: { uri?: unknown }[] }).buffers?.[0]?.uri;
  } catch {
    return buffers;
  }
  if (typeof uri !== 'string' || uri.startsWith('data:')) {
    return buffers;
  }
  let name: string;

  try {
    name = decodeURIComponent(uri);
  } catch {
    return buffers;
  }
  if (/^[^/\\:]+$/.test(name) && !name.startsWith('.')) {
    buffers.set(uri, await readBounded(path.join(path.dirname(returned), name), MAX_GLTF_BYTES));
  }
  return buffers;
};

const isNew = (content: Uint8Array, current: CurrentFile | undefined) => !current || !isSameBytes(current.content ?? new Uint8Array(0), content);

const readTextures = async (session: ModelReturnSession) => {
  const { work } = session;
  const { encoded, images: read } = getCache(session);
  const shown = work.files.filter((file) => file.role === 'texture' && file.image);
  const textures: { file: string; gamePath: string; content: Uint8Array; summary: string }[] = [];
  const problems: string[] = [];

  if (!shown.length) {
    return { textures, problems };
  }
  const images: TextureFile[] = [];

  for (const name of (await readdir(work.work)).filter((each) => IMAGE_FILE.test(each))) {
    try {
      const file = path.join(work.work, name);
      const { size, mtimeMs, ctimeMs } = await stat(file);
      const last = read.get(name);
      const bytes =
        last && last.size === size && last.mtimeMs === mtimeMs && last.ctimeMs === ctimeMs ? last.bytes : await readBounded(file, MAX_IMAGE_BYTES);

      read.set(name, { size, mtimeMs, ctimeMs, bytes });
      images.push({ name, bytes });
    } catch (error) {
      read.delete(name);
      problems.push(`${name}: ${describeError(error)}`);
    }
  }
  const originals = shown.map((file) => ({ name: file.image!.name, bytes: file.image!.bytes }));

  for (const change of findChangedTextures(originals, images)) {
    const texture = shown.find((file) => file.image!.name.toLowerCase() === change.file)!;
    const source = images.find((image) => image.name === change.source)!;

    try {
      const last = encoded.get(texture.file);
      const { content, format } =
        last && isSameBytes(last.source, source.bytes) ? last : encodeLikeTexture(texture.file, texture.bytes, decodeImage(change.source, source.bytes));

      encoded.set(texture.file, { source: source.bytes, content, format });
      if (isNew(content, await session.readCurrent(texture.file, texture.gamePath))) {
        textures.push({ file: texture.file, gamePath: texture.gamePath, content, summary: l10n.t('encoded from {0} as {1}', change.source, format) });
      }
    } catch (error) {
      problems.push(`${change.source}: ${describeError(error)}`);
    }
  }
  return { textures, problems };
};

const listMissingTextures = async (session: ModelReturnSession, changed: readonly string[]) => {
  const { work } = session;
  const shown = new Set(Object.values(work.sidecar.images).map((image) => image.toLowerCase()));
  const missing: { file: string; gamePath: string; content: Uint8Array; summary: string }[] = [];

  for (const file of work.files.filter((each) => each.role === 'texture' && each.image && shown.has(each.image.name.toLowerCase()))) {
    if (!changed.includes(file.file) && !(await session.readCurrent(file.file, file.gamePath)) && !(await session.hasFile(file.gamePath))) {
      missing.push({ file: file.file, gamePath: file.gamePath, content: file.bytes, summary: l10n.t('copied unchanged, as the mod had no copy') });
    }
  }
  return missing;
};

export const prepareModelReturn = (session: ModelReturnSession): GltfReturnBase | { error: string } => {
  const cache = getCache(session);

  cache.base ??= prepareGltfReturn(session.work.originals, session.work.nameImage, session.work.exported);
  return cache.base;
};

export const copyModelSet = async (session: ModelReturnSession): Promise<ModelReturnResult> => {
  const files = session.work.files;
  const plan = planModelWrites(session.target, files.map((file) => file.gamePath));
  const report = [l10n.t('# Model copied into the mod'), '', ...files.map((file) => l10n.t('- {0}: as the game has it', file.gamePath))];

  if ('refusal' in plan) {
    return { written: [], refusal: plan.refusal, report: [...report, '', l10n.t('## Refused'), '', plan.refusal].join('\n') };
  }
  await session.write(plan.writes.map((write, index) => ({ write, content: files[index].bytes })));
  return { written: plan.writes, report: report.join('\n') };
};

export const writeModelReturn = async (
  returned: string,
  sequence: number,
  session: ModelReturnSession,
  partial?: PartialExport,
): Promise<ModelReturnResult> => {
  const { work } = session;
  const cache = getCache(session);
  const heading = l10n.t('# Model return {0}', sequence);
  let bytes: Uint8Array;
  let buffers: Map<string, Uint8Array>;

  try {
    bytes = await readBounded(returned, MAX_GLTF_BYTES);
    buffers = /\.gltf$/i.test(returned) ? await readSeparateBuffer(returned, bytes) : new Map();
  } catch (error) {
    return { written: [], refusal: l10n.t('{0} cannot be read: {1}', path.basename(returned), describeError(error)), report: heading };
  }
  const base = prepareModelReturn(session);
  const unchangedAnimations = new Map<string, AnimationReturn | undefined>();
  const missing: string[] = [];

  for (const [name, since] of partial?.unchanged ?? []) {
    const earlier = cache.animations.get(name);

    if (since === 0) {
      unchangedAnimations.set(name, undefined);
    } else if (earlier?.sequence === since) {
      unchangedAnimations.set(name, earlier.made);
    } else {
      missing.push(name);
    }
  }
  const { last } = cache;
  const isLastAgain =
    !!last &&
    !buffers.size &&
    isSameBytes(last.bytes, bytes) &&
    last.unchanged.size === unchangedAnimations.size &&
    [...unchangedAnimations].every(([name, made]) => last.unchanged.has(name) && last.unchanged.get(name) === made);
  const converted: GltfReturnResult =
    'error' in base
      ? base
      : missing.length
        ? {
            error: l10n.t('Blender left out {0} as unchanged since an export bigFS did not take; save again in Blender, which sends every animation.', missing.join(', ')),
            needsFullExport: true,
          }
        : isLastAgain
          ? last.converted
          : gltfToW3d(work.originals, bytes, work.nameImage, {
              takenFiles: work.gameFiles,
              readBuffer: (uri) => buffers.get(uri),
              base,
              unchangedAnimations,
              memory: cache.memory,
            });

  if (!('error' in converted)) {
    cache.last = { bytes, unchanged: unchangedAnimations, converted };
  }

  if ('error' in converted) {
    return {
      written: [],
      refusal: converted.error,
      report: [heading, '', l10n.t('## Not written'), '', converted.error].join('\n'),
      needsFullExport: 'needsFullExport' in converted && converted.needsFullExport === true,
    };
  }
  if (partial) {
    for (const [name, made] of converted.animations) {
      cache.animations.set(name, { sequence: partial.sequence, made });
    }
  }
  const contextNames = await session.contextNames;
  const models: { file: string; gamePath: string; content: Uint8Array; summary: string }[] = [];
  const unchanged: string[] = [];

  for (const file of converted.files) {
    const original = work.files.find((each) => each.file === file.file && each.role !== 'texture');
    const gamePath = original?.gamePath ?? getModelGamePath(file.file);
    const current = await session.readCurrent(file.file, gamePath);

    if (current ? !isNew(file.bytes, current) : !file.isChanged) {
      if (!current) {
        unchanged.push(file.file);
      }
      continue;
    }
    const before = original ? readW3dChunkTree(original.bytes) : { chunks: [] };
    const after = readW3dChunkTree(file.bytes);
    const summary =
      original && !('error' in before) && !('error' in after)
        ? describeW3dComparison(compareW3dModels(before.chunks, after.chunks, { names: contextNames }))
        : l10n.t('A new file.');

    models.push({ file: file.file, gamePath, content: file.bytes, summary });
  }
  const { textures, problems } = await readTextures(session);
  const copied = models.length ? await listMissingTextures(session, textures.map((texture) => texture.file)) : [];
  const files = [...models, ...textures, ...copied];
  const plan = planModelWrites(session.target, files.map((file) => file.gamePath));
  const report = [
    heading,
    '',
    ...(converted.findings.length ? [l10n.t('## What the return found'), '', ...converted.findings.map((line) => `- ${line}`), ''] : []),
    ...models.flatMap((model) => [`## ${model.gamePath}`, '', '```', model.summary, '```', '']),
    ...(textures.length || copied.length
      ? [l10n.t('## Textures'), '', ...[...textures, ...copied].map((texture) => `- ${texture.gamePath}: ${texture.summary}`), '']
      : []),
    ...(unchanged.length ? [l10n.t('## Unchanged, not written'), '', l10n.t('{0} file(s) came back as they were: {1}', unchanged.length, unchanged.join(', ')), ''] : []),
    ...(problems.length ? [l10n.t('## Not written'), '', ...problems.map((problem) => `- ${problem.replace(/\n/g, '\n  ')}`), ''] : []),
  ];

  if ('refusal' in plan) {
    return { written: [], refusal: plan.refusal, report: [...report, l10n.t('## Refused'), '', plan.refusal].join('\n') };
  }
  if (plan.writes.length) {
    await session.write(plan.writes.map((write, index) => ({ write, content: files[index].content })));
  }
  return { written: plan.writes, report: report.join('\n') };
};
