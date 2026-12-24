import { describeError } from '../../core/errors';
import type { PriorityQueue } from '../../core/createPriorityQueue';
import { decodeWindows1252 } from '../../core/windows1252';
import type { MapFile } from '../../formats/map/mapFile';
import { getTextureCandidates } from '../../formats/ini/sageIniAssets';
import { readChunks } from '../../formats/w3d/w3dChunks';
import { readMeshMaterials } from '../../formats/w3d/w3dMaterialChunks';
import { parsePcaBasis } from '../../game/terrain/pcaBasis';
import { getPcaBasisPath, readPcaMaterial } from '../../game/terrain/pcaWater';
import { readWaterMaterial, type WaterMaterial, parseWaterIni } from '../../game/terrain/waterShader';
import type { TerrainAssetMessage, WaterSettingsMessage } from '../../webview/map/protocol';
import { sendTerrainTextures } from './terrainTextures';
import type { TerrainTextureSources } from '../../game/terrain/resolveClassWidth';
import { l10n } from '../../core/l10n';

const WATER_INI_PATH = 'data/ini/water.ini';

export const DEFAULT_RIVER_RIPPLE = 'WaterRippleBump.tga';

const W3D_MESH_CHUNK = 0x000;

const readFxMaterials = (bytes: Uint8Array) =>
  readChunks(bytes)
    .filter((chunk) => chunk.type === W3D_MESH_CHUNK)
    .flatMap((mesh) => readMeshMaterials(readChunks(mesh.payload)).fxMaterials);

const readWaterModel = async (
  name: string,
  bytes: Uint8Array,
  sources: TerrainTextureSources,
  problems: string[],
): Promise<WaterMaterial> => {
  const fxMaterials = readFxMaterials(bytes);
  const material = readWaterMaterial(fxMaterials.map((fx) => fx.properties));
  const pca = readPcaMaterial(fxMaterials);
  const basisPath = pca && getPcaBasisPath(pca);

  if (pca && basisPath) {
    try {
      const basisBytes = await sources.readFile(basisPath);
      const basis = basisBytes ? parsePcaBasis(decodeWindows1252(basisBytes)) : l10n.t('{0} is not in the load order', basisPath);

      if (typeof basis === 'string') {
        pca.basisProblem = basis.startsWith(basisPath) ? basis : `${basisPath}: ${basis}`;
        problems.push(l10n.t('water material {0}: {1}; its normal map stays flat', name, pca.basisProblem));
      } else {
        pca.basis = basis;
      }
    } catch (error) {
      pca.basisProblem = `${basisPath}: ${describeError(error)}`;
      problems.push(l10n.t('water material {0}: {1}', name, pca.basisProblem));
    }
  }
  return pca ? { ...material, pca } : material;
};

const listNamedTextures = (
  map: MapFile,
  materials: ReadonlyMap<string, WaterMaterial>,
  skyTextures: readonly (string | undefined)[],
): string[] => {
  const names = new Map<string, string>();
  const add = (name: string | undefined) => {
    if (name && !names.has(name.toLowerCase())) {
      names.set(name.toLowerCase(), name);
    }
  };

  add(map.environment?.cloudTexture);
  add(map.environment?.macroTexture);
  for (const body of map.standingWater ?? []) {
    const material = materials.get(body.fxShader.toLowerCase());

    add(material?.envTexture ?? body.skyTexture);
    add(material?.bumpTexture ?? body.bumpTexture);
    add(material?.waveTexture);
    material?.pca?.coefficientTextures.forEach(add);
    add(material?.pca?.noiseTexture);
    add(material?.pca?.frothTexture);
  }
  if (map.rivers?.length) {
    add(map.standingWater?.find((body) => body.bumpTexture)?.bumpTexture ?? DEFAULT_RIVER_RIPPLE);
  }
  for (const river of map.rivers ?? []) {
    add(river.riverTexture);
    add(river.noiseTexture);
    add(river.alphaEdgeTexture);
    add(river.sparkleTexture);
  }
  for (const wave of map.waves ?? []) {
    if (wave.points.length) {
      add(wave.waveTexture);
    }
  }
  skyTextures.forEach(add);
  return [...names.values()];
};

export const sendTerrainAssets = async (
  map: MapFile,
  sources: TerrainTextureSources,
  post: (message: unknown) => unknown,
  queue?: PriorityQueue,
): Promise<void> => {
  await sendTerrainTextures(map.blendTiles?.textureClasses ?? [], sources, post, { queue });
  await sendWaterAssets(map, sources, post);
};

export const sendWaterAssets = async (
  map: MapFile,
  sources: TerrainTextureSources,
  post: (message: unknown) => unknown,
  sent: ReadonlySet<string> = new Set(),
): Promise<void> => {
  const problems: string[] = [];
  let water: ReturnType<typeof parseWaterIni> | undefined;

  try {
    const bytes = await sources.readFile(WATER_INI_PATH);

    if (bytes) {
      water = parseWaterIni(decodeWindows1252(bytes));
    } else {
      problems.push(l10n.t('{0} is not in the load order; the shipped defaults stand', WATER_INI_PATH));
    }
  } catch (error) {
    problems.push(`${WATER_INI_PATH}: ${describeError(error)}`);
  }

  const materials = new Map<string, WaterMaterial>();

  for (const { fxShader } of map.standingWater ?? []) {
    const key = fxShader.toLowerCase();

    if (!fxShader || materials.has(key)) {
      continue;
    }
    try {
      const bytes = await sources.readFile(fxShader);

      if (bytes) {
        materials.set(key, await readWaterModel(fxShader, bytes, sources, problems));
      } else {
        problems.push(l10n.t('water material {0} is not in the load order', fxShader));
      }
    } catch (error) {
      problems.push(l10n.t('water material {0}: {1}', fxShader, describeError(error)));
    }
  }

  const settings: WaterSettingsMessage = {
    kind: 'waterSettings',
    sets: [...(water?.sets.values() ?? [])],
    transparency: water ? { depth: water.transparency.depth, minOpacity: water.transparency.minOpacity } : undefined,
    materials: [...materials].map(([fxShader, material]) => ({ fxShader, material })),
    problems,
  };

  post(settings);

  const named = listNamedTextures(map, materials, settings.sets.map((set) => set.texture));

  await sendNamedTextures(
    named.filter((name) => !sent.has(name.toLowerCase())),
    sources,
    post,
  );
};

export const sendNamedTextures = async (
  names: readonly string[],
  sources: TerrainTextureSources,
  post: (message: TerrainAssetMessage) => unknown,
): Promise<void> => {
  for (const name of names) {
    let message: TerrainAssetMessage = {
      kind: 'terrainAsset',
      name: name.toLowerCase(),
      path: undefined,
      bytes: undefined,
      missing: l10n.t('{0} is not in the load order', name),
    };

    try {
      for (const candidate of getTextureCandidates(name)) {
        const bytes = await sources.readFile(candidate);

        if (bytes) {
          message = { ...message, path: candidate, bytes: new Uint8Array(bytes), missing: undefined };
          break;
        }
      }
    } catch (error) {
      message = { ...message, missing: `${name}: ${describeError(error)}` };
    }
    post(message);
  }
};
