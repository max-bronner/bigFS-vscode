import { MAX_CATALOGUE_OBJECTS } from './catalogueModel';

const MAX_LINEAGE = 8;

const MAX_LINES = 20000;

export interface TemplateFacts {
  name: string;
  kindOf: string[];
  draws: string[];
  behaviors: string[];
  editorSorting?: string;
  isHarvestable: boolean;
  side?: string;
  model?: string;
  soundAmbient?: string;
  radius?: number;
}

interface OwnFacts {
  parent?: string;
  kindOf?: string[];
  draws: string[];
  behaviors: string[];
  editorSorting?: string;
  isHarvestable?: boolean;
  side?: string;
  model?: string;
  soundAmbient?: string;
  radius?: number;
}

const stripComment = (line: string): string => line.replace(/(;|\/\/).*$/, '').trim();

export const readOwnTemplateFacts = (lines: readonly string[], findMacro: (name: string) => string | undefined = () => undefined): OwnFacts => {
  const own: OwnFacts = { draws: [], behaviors: [] };
  const header = /^\s*(?:ChildObject|ObjectReskin)\s+\S+\s+(\S+)/i.exec(lines[0] ?? '');
  let treeModule = false;
  let treeModel: string | undefined;

  own.parent = header?.[1];
  for (const raw of lines.slice(1, MAX_LINES)) {
    const line = stripComment(raw);
    const field = /^(\w+)\s*=\s*(.*)$/.exec(line);

    if (!field) {
      if (/^End$/i.test(line)) {
        treeModule = false;
      }
      continue;
    }
    const [, key, value] = field;
    const first = value.split(/\s+/)[0] ?? '';

    switch (key.toLowerCase()) {
      case 'draw':
        own.draws.push(first);
        treeModule = /^W3D(Tree|Prop)Draw$/i.test(first);
        break;
      case 'behavior':
      case 'body':
      case 'clientupdate':
      case 'clientbehavior':
        own.behaviors.push(first);
        treeModule = false;
        break;
      case 'kindof':
        own.kindOf ??= value
          .split(/\s+/)
          .flatMap((token) => (findMacro(token) ?? token).split(/\s+/))
          .filter(Boolean)
          .map((flag) => flag.toUpperCase());
        break;
      case 'editorsorting':
        own.editorSorting ??= first.toUpperCase();
        break;
      case 'isharvestable':
        own.isHarvestable ??= /^yes$/i.test(first);
        break;
      case 'side':
        own.side ??= first;
        break;
      case 'soundambient':
        own.soundAmbient ??= first;
        break;
      case 'geometrymajorradius':
        own.radius ??= Number.isFinite(parseFloat(first)) ? parseFloat(first) : undefined;
        break;
      case 'modelname':
        if (treeModule) {
          treeModel ??= first;
        }
        break;
      case 'model':
        if (!/^none$/i.test(first)) {
          own.model ??= first;
        }
        break;
    }
  }
  own.model = treeModel ?? own.model;
  return own;
};

const YIELD_EVERY = 64;

export const readTemplateFacts = async (
  names: readonly string[],
  readDefinition: (name: string) => Promise<readonly string[] | undefined>,
  findMacro?: (name: string) => string | undefined,
  yieldNow?: () => Promise<void>,
): Promise<TemplateFacts[]> => {
  const known = new Map<string, Promise<OwnFacts | undefined>>();
  const readOwn = (name: string): Promise<OwnFacts | undefined> => {
    const key = name.toLowerCase();
    let found = known.get(key);

    if (!found) {
      found = readDefinition(name)
        .catch(() => undefined)
        .then((lines) => (lines?.length ? readOwnTemplateFacts(lines, findMacro) : undefined));
      known.set(key, found);
    }
    return found;
  };
  const facts: TemplateFacts[] = [];

  for (const [at, name] of names.slice(0, MAX_CATALOGUE_OBJECTS).entries()) {
    if (yieldNow && at % YIELD_EVERY === YIELD_EVERY - 1) {
      await yieldNow();
    }
    const lineage: OwnFacts[] = [];
    const seen = new Set<string>();

    for (let next: string | undefined = name; next && lineage.length < MAX_LINEAGE && !seen.has(next.toLowerCase()); ) {
      seen.add(next.toLowerCase());

      const own = await readOwn(next);

      if (!own) {
        break;
      }
      lineage.push(own);
      next = own.parent;
    }
    if (!lineage.length) {
      continue;
    }
    const pick = <K extends keyof OwnFacts>(key: K): OwnFacts[K] | undefined => lineage.find((own) => own[key] !== undefined)?.[key];

    facts.push({
      name,
      kindOf: pick('kindOf') ?? [],
      draws: [...new Set(lineage.flatMap((own) => own.draws))],
      behaviors: [...new Set(lineage.flatMap((own) => own.behaviors))],
      editorSorting: pick('editorSorting'),
      isHarvestable: pick('isHarvestable') ?? false,
      side: pick('side'),
      model: pick('model'),
      soundAmbient: pick('soundAmbient'),
      radius: pick('radius'),
    });
  }
  return facts;
};

export interface TerrainFacts {
  name: string;
  texture?: string;
  classType?: string;
  regions: string[];
}

export const readTerrainFacts = (name: string, lines: readonly string[]): TerrainFacts => {
  const facts: TerrainFacts = { name, regions: [] };

  for (const raw of lines.slice(0, MAX_LINES)) {
    const line = stripComment(raw);
    const texture = /^Texture\s*=\s*(\S+)/i.exec(line);
    const terrainClass = /^Class\s*=\s*(.*)$/i.exec(line);

    if (texture) {
      facts.texture ??= texture[1];
    } else if (terrainClass && facts.classType === undefined) {
      for (const part of terrainClass[1].split(/\s+NEXT\s+/i)) {
        const [key, ...value] = part.trim().split(/\s+/);
        const text = value.join(' ').toLowerCase();

        if (/^type$/i.test(key ?? '') && text) {
          facts.classType ??= text;
        } else if (/^region$/i.test(key ?? '') && text && !facts.regions.includes(text)) {
          facts.regions.push(text);
        }
      }
    }
  }
  return facts;
};
