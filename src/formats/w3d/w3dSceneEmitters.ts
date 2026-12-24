import type { ToolBox } from "../../core/toolRegistry";
import type { W3dEmitter } from "./w3dEmitters";
import type { W3dFile } from "./w3dTools";
import { parseW3dTool } from "./w3dTools";
import { loadSceneTexture } from "./w3dSceneDraws";
import type { DecodePng, LoadFile, SceneTexture } from "./w3dSceneDraws";

export interface SceneEmitter {
  emitter: W3dEmitter;
  source?: string;
  bone?: number;
  texture?: SceneTexture;
}

export interface SceneEmitters {
  emitters: SceneEmitter[];
  missingAggregates: string[];
  missingTextures: string[];
}

export const MAX_AGGREGATES = 64;
export const MAX_EMITTERS = 64;

export const getEmitterReach = ({ velocity, acceleration, lifetime, sizes }: W3dEmitter): number => {
  const travel = (axis: number) =>
    Math.abs(velocity[axis] * lifetime) + Math.abs(acceleration[axis]) * lifetime * lifetime * 0.5;
  const size = Math.max(0, ...sizes.map((key) => key.value));

  return Math.min(60, Math.max(2, Math.hypot(travel(0), travel(1), travel(2)) + size));
};

const listAggregateFiles = (name: string): string[] => {
  const container = name.split(".")[0];

  return [...new Set([name, container])].map((stem) => `${stem}.w3d`);
};

export const loadSceneEmitters = async (
  file: W3dFile,
  loadFile: LoadFile,
  tools: ToolBox,
  decodePng?: DecodePng,
): Promise<SceneEmitters> => {
  const parse = tools.use(parseW3dTool);
  const found: SceneEmitter[] = file.emitters.map((emitter) => ({ emitter }));
  const missingAggregates: string[] = [];
  const loaded = new Map<string, Promise<W3dFile | undefined>>();
  const subObjects = (file.hlod?.aggregates?.subObjects ?? []).slice(0, MAX_AGGREGATES);

  for (const sub of subObjects) {
    const key = sub.name.toLowerCase();
    let loading = loaded.get(key);

    if (!loading) {
      loading = (async () => {
        for (const fileName of listAggregateFiles(sub.name)) {
          const bytes = await loadFile(fileName);
          const parsed = bytes && (await parse(bytes).catch(() => undefined));

          if (parsed) {
            return parsed;
          }
        }
        return undefined;
      })();
      loaded.set(key, loading);
    }
    const aggregate = await loading;

    if (!aggregate) {
      missingAggregates.push(sub.name);
      continue;
    }
    found.push(...aggregate.emitters.map((emitter) => ({ emitter, source: sub.name, bone: sub.bone })));
  }

  const emitters = found.slice(0, MAX_EMITTERS);
  const images = new Map<string, Promise<SceneTexture | undefined>>();
  const textured = await Promise.all(
    emitters.map(async (scene) => {
      const name = scene.emitter.textureName;

      if (!name) {
        return scene;
      }
      const key = name.toLowerCase();
      let loading = images.get(key);

      if (!loading) {
        loading = loadSceneTexture(name, loadFile, tools, decodePng).catch(() => undefined);
        images.set(key, loading);
      }
      const texture = await loading;

      return texture ? { ...scene, texture } : scene;
    }),
  );

  return {
    emitters: textured,
    missingAggregates: [...new Set(missingAggregates)],
    missingTextures: [
      ...new Set(textured.filter((scene) => scene.emitter.textureName && !scene.texture).map((scene) => scene.emitter.textureName)),
    ],
  };
};
