import { DEFAULT_ANIMAL_WANDER, type AnimalWander, type CritterTemplate } from '../../game/objects/animalWander';
import { findModuleLines, type MapCheckFactSources } from '../../services/map/mapCheckFacts';

const MAX_TEMPLATES = 4000;
const MAX_MACRO_DEPTH = 4;

const stripComment = (line: string): string => line.replace(/(;|\/\/).*$/, '').trim();

const readValues = (lines: readonly string[], field: string): string[] => {
  const pattern = new RegExp(`^${field}\\s*=\\s*(.*)$`, 'i');

  return lines.flatMap((line) => {
    const match = pattern.exec(stripComment(line));

    return match ? [match[1].trim()] : [];
  });
};

const toNumber = (value: string | undefined, findMacro: (name: string) => string | undefined): number | undefined => {
  let text = value?.split(/\s+/)[0];

  for (let depth = 0; text !== undefined && depth <= MAX_MACRO_DEPTH; depth++) {
    const number = parseFloat(text);

    if (Number.isFinite(number) && /^[-+.\d]/.test(text)) {
      return number;
    }
    text = findMacro(text)?.trim().split(/\s+/)[0];
  }
  return undefined;
};

const readKindOf = (lines: readonly string[], findMacro: (name: string) => string | undefined): Set<string> => {
  const flags = new Set<string>();
  const add = (token: string, depth: number) => {
    const expanded = depth < MAX_MACRO_DEPTH ? findMacro(token) : undefined;

    if (expanded) {
      expanded.split(/\s+/).filter(Boolean).forEach((each) => add(each, depth + 1));
    } else {
      flags.add(token.toUpperCase());
    }
  };

  readValues(lines, 'KindOf')[0]?.split(/\s+/).filter(Boolean).forEach((token) => add(token, 0));
  return flags;
};

const readPanicSpeed = (lines: readonly string[], findMacro: (name: string) => string | undefined): number | undefined => {
  for (let start = 0; start < lines.length; start++) {
    if (!/^LocomotorSet\b/i.test(stripComment(lines[start]))) {
      continue;
    }

    const end = lines.findIndex((line, index) => index > start && /^End$/i.test(stripComment(line)));
    const block = lines.slice(start + 1, end < 0 ? lines.length : end);

    if (/^SET_PANIC$/i.test(readValues(block, 'Condition')[0] ?? '')) {
      return toNumber(readValues(block, 'Speed')[0], findMacro);
    }
  }
  return undefined;
};

export const readAnimalWander = (module: readonly string[], findMacro: (name: string) => string | undefined): AnimalWander => {
  const read = (field: string, fallback: number) => toNumber(readValues(module, field)[0], findMacro) ?? fallback;

  return {
    wanderPercentage: read('WanderPercentage', DEFAULT_ANIMAL_WANDER.wanderPercentage),
    maxWanderDistance: read('MaxWanderDistance', DEFAULT_ANIMAL_WANDER.maxWanderDistance),
    maxWanderRadius: read('MaxWanderRadius', DEFAULT_ANIMAL_WANDER.maxWanderRadius),
    fleeRange: read('FleeRange', DEFAULT_ANIMAL_WANDER.fleeRange),
    fleeDistance: read('FleeDistance', DEFAULT_ANIMAL_WANDER.fleeDistance),
    updateTimer: Math.trunc(read('UpdateTimer', DEFAULT_ANIMAL_WANDER.updateTimer)),
  };
};

export const readCritterTemplate = (
  template: string,
  lines: readonly string[],
  findMacro: (name: string) => string | undefined,
): CritterTemplate | undefined => {
  const animal = findModuleLines(lines, 'AnimalAIUpdate');
  const emitter = findModuleLines(lines, 'CritterEmitterUpdate');
  const isSaltLick = readKindOf(lines, findMacro).has('SALT_LICK');

  if (!animal && !emitter && !isSaltLick) {
    return undefined;
  }

  const panicSpeed = animal && readPanicSpeed(lines, findMacro);
  const fx = emitter
    ?.flatMap((line) => readValues([line], 'FX'))
    .flatMap((value) => value.split(/\s+/))
    .filter((name) => name && !/^none$/i.test(name));

  return {
    template,
    radius: toNumber(readValues(lines, 'GeometryMajorRadius')[0], findMacro) ?? 0,
    ...(animal ? { wander: readAnimalWander(animal, findMacro) } : {}),
    ...(isSaltLick ? { isSaltLick } : {}),
    ...(emitter && fx?.length
      ? { emitter: { fx, reloadSeconds: Math.max(0, (toNumber(readValues(emitter, 'ReloadTime')[0], findMacro) ?? 0) / 1000) } }
      : {}),
    ...(panicSpeed !== undefined && panicSpeed > 0 ? { panicSpeed } : {}),
  };
};

export const readCritterTemplates = async (
  templates: readonly string[],
  sources: Pick<MapCheckFactSources, 'readObject' | 'findMacro'>,
): Promise<CritterTemplate[]> => {
  const critters: CritterTemplate[] = [];

  for (const template of [...new Set(templates)].slice(0, MAX_TEMPLATES)) {
    if (template.startsWith('*')) {
      continue;
    }

    const lines = await sources.readObject(template).catch(() => undefined);
    const critter = lines && readCritterTemplate(template, lines, (name) => sources.findMacro(name));

    if (critter) {
      critters.push(critter);
    }
  }
  return critters;
};
