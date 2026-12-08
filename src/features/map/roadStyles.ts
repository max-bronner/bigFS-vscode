import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import { readBlockFields } from '../../game/objects/readBlockFields';
import type { RoadStyleView, RoadStylesMessage } from '../../webview/map/protocol';

export interface RoadStyleSources {
  readRoadBlock(name: string): Promise<string[] | undefined>;
  getSchema(): Promise<SageIniSchema>;
}

const readNumber = (text: string | undefined) => {
  const value = text === undefined ? NaN : Number(text);

  return Number.isFinite(value) ? value : undefined;
};

export const readRoadStyle = (name: string, lines: readonly string[], schema: SageIniSchema): RoadStyleView => {
  const parsed = parseSageIni([...lines], schema);
  const block = parsed.blocks[0];
  const fields = block ? readBlockFields(parsed, block) : new Map<string, string[][]>();
  const last = (key: string) => fields.get(key)?.at(-1)?.[0];

  return {
    name,
    width: readNumber(last('roadwidth')),
    widthInTexture: readNumber(last('roadwidthintexture')),
    texture: last('texture'),
  };
};

export const MAX_ROAD_TYPES_LISTED = 2000;

export const listRoadTypes = (names: Iterable<string>, isDeclared: (name: string) => boolean): string[] => {
  const seen = new Set<string>();
  const listed: string[] = [];

  for (const name of names) {
    const key = name.toLowerCase();

    if (listed.length >= MAX_ROAD_TYPES_LISTED) {
      break;
    }
    if (!seen.has(key) && isDeclared(name)) {
      seen.add(key);
      listed.push(name);
    }
  }
  return listed;
};

export const readRoadStyles = async (names: readonly string[], sources: RoadStyleSources): Promise<RoadStylesMessage> => {
  const schema = await sources.getSchema();
  const roads: RoadStyleView[] = [];

  for (const name of names) {
    const lines = await sources.readRoadBlock(name);

    if (lines) {
      roads.push(readRoadStyle(name, lines, schema));
    }
  }
  return { kind: 'roadStyles', roads };
};
