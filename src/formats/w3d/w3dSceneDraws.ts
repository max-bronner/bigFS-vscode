import type { ToolBox } from "../../core/toolRegistry";
import { decodeDdsTool, decodeTgaTool } from "../texture/textureTools";
import type { RgbaImage } from "../texture/textureTools";
import { buildBumpOffsets } from "./w3dBumpMap";
import {
  HOUSE_COLOR_INI,
  PLAYER_COLOR_INI,
  parseHouseColours,
  parsePlayerColours,
} from "./w3dHouseColour";
import type { PlayerColour } from "./w3dHouseColour";
import type { W3dTexture } from "./w3dMaterialChunks";
import type { W3dMaterialDraw } from "./w3dMaterialTypes";
import type { W3dMesh } from "./w3dTools";
import { UV_MAPPER, isUvMapperAnimated } from "./w3dUvMapper";
import type { W3dUvMapper } from "./w3dUvMapper";

export interface SceneDraw
  extends Omit<W3dMaterialDraw, "texture" | "detailTexture" | "normalMap"> {
  texture?: number;
  textured: boolean;
  detailTexture?: number;
  normalMap?: number;
  houseMask?: number;
}

export interface SceneTextureAddressing {
  clampU: boolean;
  clampV: boolean;
}

export type LoadFile = (fileName: string) => Promise<Uint8Array | undefined>;

export type DecodePng = (bytes: Uint8Array) => RgbaImage;

export interface SceneTexture extends RgbaImage {
  luminanceJpeg?: Uint8Array;
}

export type DrawnTextureRole = "colour" | "normalMap" | "other";

export type DrawnTextureUse = "detail" | "environment" | "moving" | "bump" | "houseColour";

export interface DrawnTexture {
  name: string;
  stem: string;
  role: DrawnTextureRole;
  uses: DrawnTextureUse[];
  texture?: number;
  meshes: string[];
  passes: number[];
}

export interface SceneDraws {
  textures: SceneTexture[];
  addressing: SceneTextureAddressing[];
  textureStems: string[];
  missing: string[];
  playerColours: PlayerColour[];
  draws: SceneDraw[][];
  uvs: (Float32Array | undefined)[];
  drawnTextures: DrawnTexture[];
}

const flipV = (uvs: Float32Array): Float32Array =>
  uvs.map((value, index) => (index % 2 ? 1 - value : value));

const bumpOffsets = new WeakMap<RgbaImage, RgbaImage>();

const getBumpOffsets = (image: RgbaImage): RgbaImage => {
  let offsets = bumpOffsets.get(image);

  if (!offsets) {
    offsets = buildBumpOffsets(image);
    bumpOffsets.set(image, offsets);
  }
  return offsets;
};

const getOverrideStem = (name: string): string =>
  name.slice(name.search(/[^\\/]*$/)).replace(/\.[^.]*$/, "").toLowerCase();

const removeExtension = (fileName: string): string => fileName.replace(/\.[^.]*$/, "");

export const listTextureFiles = (name: string): string[] => {
  const stem = removeExtension(name);

  return [`${stem}.dds`, `${stem}.tga`, `${stem}.png`];
};

const loadTexture = async (
  name: string,
  loadFile: LoadFile,
  tools: ToolBox,
  decodePng: DecodePng | undefined,
): Promise<SceneTexture | undefined> => {
  const [ddsFile, tgaFile, pngFile] = listTextureFiles(name);

  for (const [file, tool] of [
    [ddsFile, decodeDdsTool],
    [tgaFile, decodeTgaTool],
  ] as const) {
    const bytes = await loadFile(file);

    if (bytes) {
      try {
        return (await tools.use(tool)(bytes)).levels[0];
      } catch {
      }
    }
  }

  if (!decodePng) {
    return undefined;
  }

  const [alpha, colour] = await Promise.all([loadFile(pngFile), loadFile(`${removeExtension(name)}.jpg`)]);

  try {
    const image = alpha && decodePng(alpha);

    return image && (colour ? { ...image, luminanceJpeg: Uint8Array.from(colour) } : image);
  } catch {
    return undefined;
  }
};

export const loadSceneTexture = (
  name: string,
  loadFile: LoadFile,
  tools: ToolBox,
  decodePng?: DecodePng,
): Promise<SceneTexture | undefined> => loadTexture(name, loadFile, tools, decodePng);

const isEnvironmentMapper = (mapper: W3dUvMapper | undefined): boolean =>
  !!mapper &&
  [
    UV_MAPPER.ENVIRONMENT,
    UV_MAPPER.CHEAP_ENVIRONMENT,
    UV_MAPPER.WS_CLASSIC_ENVIRONMENT,
    UV_MAPPER.WS_ENVIRONMENT,
    UV_MAPPER.BUMP_ENVIRONMENT,
  ].some((type) => type === mapper.type);

const isMovingMapper = (mapper: W3dUvMapper | undefined): boolean =>
  !!mapper && mapper.type !== UV_MAPPER.BUMP_ENVIRONMENT && isUvMapperAnimated(mapper);

const getMapperUse = (mapper: W3dUvMapper | undefined): DrawnTextureUse | undefined =>
  isEnvironmentMapper(mapper) ? "environment" : isMovingMapper(mapper) ? "moving" : undefined;

interface DrawSample {
  name: string;
  role: DrawnTextureRole;
  use?: DrawnTextureUse;
}

const listDrawSamples = (draw: W3dMaterialDraw, mask: string | undefined): DrawSample[] => {
  const [firstMapper, secondMapper] = draw.surface.mappers ?? [];
  const drawn: DrawSample[] = [];

  if (draw.texture) {
    drawn.push(
      draw.surface.bumpOffset
        ? { name: draw.texture.name, role: "other", use: "bump" }
        : { name: draw.texture.name, role: "colour", use: getMapperUse(firstMapper) },
    );
  }
  if (draw.detailTexture) {
    drawn.push({ name: draw.detailTexture.name, role: "other", use: getMapperUse(secondMapper) ?? "detail" });
  }
  if (draw.normalMap) {
    drawn.push({ name: draw.normalMap, role: "normalMap" });
  }
  if (mask) {
    drawn.push({ name: mask, role: "other", use: "houseColour" });
  }
  return drawn;
};

const listDrawnTextures = (
  meshes: readonly W3dMesh[],
  getMask: (draw: W3dMaterialDraw) => string | undefined,
  findTexture: (name: string) => number | undefined,
): DrawnTexture[] => {
  const listed = new Map<string, DrawnTexture>();
  const addOnce = <T>(list: T[], value: T) => {
    if (!list.includes(value)) {
      list.push(value);
    }
  };

  for (const mesh of meshes) {
    for (const draw of mesh.draws) {
      for (const { name, role, use } of listDrawSamples(draw, getMask(draw))) {
        const stem = getOverrideStem(name);
        const key = `${role}|${stem}`;
        let texture = listed.get(key);

        if (!texture) {
          if (listed.size >= MAX_TEXTURE_NAMES) {
            continue;
          }
          texture = { name, stem, role, uses: [], texture: findTexture(name), meshes: [], passes: [] };
          listed.set(key, texture);
        }
        if (use) {
          addOnce(texture.uses, use);
        }
        addOnce(texture.meshes, mesh.name);
        addOnce(texture.passes, draw.pass);
      }
    }
  }
  return [...listed.values()];
};

interface TextureUse extends W3dTexture {
  isBumpMap?: boolean;
}

const getUseKey = ({ name, clampU, clampV, isBumpMap }: TextureUse) =>
  `${name}|${clampU}|${clampV}|${!!isBumpMap}`;

const getBaseUse = ({ texture, surface }: W3dMaterialDraw): TextureUse | undefined =>
  texture && { ...texture, isBumpMap: surface.bumpOffset };

const getNormalMapUse = ({ normalMap }: W3dMaterialDraw): TextureUse | undefined =>
  normalMap ? { name: normalMap, clampU: false, clampV: false } : undefined;

const getUses = (draw: W3dMaterialDraw): TextureUse[] =>
  [getBaseUse(draw), draw.detailTexture, getNormalMapUse(draw)].flatMap((use) =>
    use ? [use] : [],
  );

export const MAX_TEXTURE_NAMES = 256;

const loadHouseColours = async (meshes: readonly W3dMesh[], loadFile: LoadFile) => {
  const bytes = meshes.some((mesh) => mesh.draws.some((draw) => draw.surface.houseColourable))
    ? await loadFile(HOUSE_COLOR_INI)
    : undefined;

  return parseHouseColours(bytes ? new TextDecoder("windows-1252").decode(bytes) : "");
};

const dropUntexturedTextures = (meshes: readonly W3dMesh[]): readonly W3dMesh[] =>
  meshes.map((mesh) =>
    mesh.draws.some((draw) => draw.surface.untextured)
      ? {
          ...mesh,
          draws: mesh.draws.map((draw) =>
            draw.surface.untextured
              ? { ...draw, texture: undefined, detailTexture: undefined }
              : draw,
          ),
        }
      : mesh,
  );

export const loadSceneDraws = async (
  allMeshes: readonly W3dMesh[],
  loadFile: LoadFile,
  tools: ToolBox,
  decodePng?: DecodePng,
): Promise<SceneDraws> => {
  const meshes = dropUntexturedTextures(allMeshes);
  const houseColours = await loadHouseColours(meshes, loadFile);
  const getMaskUse = ({ texture, surface }: W3dMaterialDraw): TextureUse | undefined => {
    const mask =
      texture && surface.houseColourable
        ? houseColours.get(texture.name.toLowerCase())
        : undefined;

    return mask === undefined ? undefined : { name: mask, clampU: false, clampV: false };
  };
  const uses = new Map(
    meshes.flatMap((mesh) =>
      mesh.draws
        .flatMap((draw) => [...getUses(draw), getMaskUse(draw)])
        .flatMap((use) => (use ? [[getUseKey(use), use] as const] : [])),
    ),
  );
  const names = [...new Set([...uses.values()].map((use) => use.name))].slice(
    0,
    MAX_TEXTURE_NAMES,
  );
  const drawnNames = new Set(
    meshes.flatMap((mesh) => mesh.draws.flatMap(getUses)).map((use) => use.name),
  );
  const decoded = new Map(
    await Promise.all(
      names.map(async (name) => [name, await loadTexture(name, loadFile, tools, decodePng)] as const),
    ),
  );
  const hasMask = meshes.some((mesh) => mesh.draws.some((draw) => getMaskUse(draw)));
  const playerColourBytes = hasMask ? await loadFile(PLAYER_COLOR_INI) : undefined;
  const playerColours = playerColourBytes
    ? parsePlayerColours(new TextDecoder("windows-1252").decode(playerColourBytes))
    : [];
  const textures: SceneTexture[] = [];
  const addressing: SceneTextureAddressing[] = [];
  const textureStems: string[] = [];
  const indexOfUse = new Map<string, number>();

  for (const [key, use] of uses) {
    const image = decoded.get(use.name);

    if (image) {
      indexOfUse.set(key, textures.length);
      textures.push(use.isBumpMap ? getBumpOffsets(image) : image);
      addressing.push({ clampU: use.clampU, clampV: use.clampV });
      textureStems.push(use.isBumpMap ? "" : getOverrideStem(use.name));
    }
  }

  const indexOfName = new Map<string, number>();

  for (const [key, use] of [...uses].sort(([, a], [, b]) => Number(!!a.isBumpMap) - Number(!!b.isBumpMap))) {
    const at = indexOfUse.get(key);

    if (at !== undefined && !indexOfName.has(use.name)) {
      indexOfName.set(use.name, at);
    }
  }
  const findIndex = (use: TextureUse | undefined) =>
    use && indexOfUse.get(getUseKey(use));
  const flipAll = meshes.map(() => {
    const flipped = new Map<Float32Array, Float32Array>();

    return (uvs: Float32Array | undefined) => {
      if (uvs && !flipped.has(uvs)) {
        flipped.set(uvs, flipV(uvs));
      }
      return uvs && flipped.get(uvs);
    };
  });

  return {
    textures,
    addressing,
    textureStems,
    missing: [...drawnNames].filter((name) => !decoded.get(name)),
    playerColours,
    draws: meshes.map((mesh, at) =>
      mesh.draws.map((draw) => ({
        ...draw,
        uvs: flipAll[at](draw.uvs),
        detailUvs: flipAll[at](draw.detailUvs),
        texture: findIndex(getBaseUse(draw)),
        textured: !!draw.texture,
        detailTexture: findIndex(draw.detailTexture),
        normalMap: findIndex(getNormalMapUse(draw)),
        houseMask: findIndex(getMaskUse(draw)),
      })),
    ),
    uvs: meshes.map((mesh, at) => flipAll[at](mesh.uvs)),
    drawnTextures: listDrawnTextures(
      meshes,
      (draw) => getMaskUse(draw)?.name,
      (name) => indexOfName.get(name),
    ),
  };
};
