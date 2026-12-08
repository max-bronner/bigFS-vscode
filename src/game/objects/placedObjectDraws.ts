import type { SageBlock, SageDocument } from '../../formats/ini/sageIniParser';
import { readBlockFields } from './readBlockFields';

export type NoModelReason = 'the model is NONE' | 'no drawing Draw module' | 'no Draw module';

export interface BesideModel {
  model: string;
  isFloor: boolean;
  snowTexture?: string;
}

export interface StateTexture {
  from: string;
  to: string;
}

export interface StandingParticles {
  bone?: string;
  system: string;
  followsBone: boolean;
}

export interface PlacedDraws {
  body?: string;
  reason?: NoModelReason;
  beside: BesideModel[];
  anchor?: [number, number];
  sways?: boolean;
  isTainted?: boolean;
  animation?: IdleAnimation;
  snowTextures?: StateTexture[];
  particles?: StandingParticles[];
}

export interface IdleAnimation {
  name: string;
  mode?: string;
  startsAtFirst: boolean;
  startsAtLast: boolean;
}

export const TREE_DRAW_MODULE = 'W3DTreeDraw';
export const FLOOR_DRAW_MODULE = 'W3DFloorDraw';

const MODEL_STATE = /^(DefaultModelConditionState|ModelConditionState)$/i;
const WRAPPER = /^(AddModule|ReplaceModule)$/i;
const isNone = (value: string | undefined) => !value || /^none$/i.test(value);

interface DrawModule {
  type: string;
  model?: string;
  offersModel: boolean;
  isModelModule: boolean;
  startsHidden: boolean;
  ridesBone: boolean;
  isTainted: boolean;
  animation?: IdleAnimation;
  snowTextures?: StateTexture[];
  snowTexture?: string;
  particles: StandingParticles[];
}

const readSnowTextures = (parsed: SageDocument, states: SageBlock[], model: string | undefined): StateTexture[] | undefined => {
  const snowy = states.find((state) => {
    const conditions = (state.name ?? '').split(/\s+/).filter(Boolean);

    return /^modelconditionstate$/i.test(state.keyword) && conditions.length > 0 && conditions.every((each) => /^snow$/i.test(each));
  });
  const fields = snowy && readBlockFields(parsed, snowy);
  const textures = (fields?.get('texture') ?? []).flatMap(([from, to]) => (from && to ? [{ from, to }] : []));

  return textures.length && model && readStateModel(fields?.get('model')).model?.toLowerCase() === model.toLowerCase()
    ? textures
    : undefined;
};

const readStateAnimation = (parsed: SageDocument, state: SageBlock | undefined): IdleAnimation | undefined => {
  const block = state?.children.find((child) => /^animation$/i.test(child.keyword));
  const fields = block && readBlockFields(parsed, block);
  const name = fields?.get('animationname')?.[0]?.join(' ').trim();

  if (!state || !fields || !name) {
    return undefined;
  }

  const flags = (readBlockFields(parsed, state).get('flags') ?? []).flat().map((flag) => flag.toUpperCase());

  return {
    name,
    mode: fields.get('animationmode')?.[0]?.[0],
    startsAtFirst: flags.includes('START_FRAME_FIRST'),
    startsAtLast: flags.includes('START_FRAME_LAST'),
  };
};

const readIdleAnimation = (parsed: SageDocument, draw: SageBlock, states: SageBlock[]): IdleAnimation | undefined =>
  readStateAnimation(parsed, draw.children.find((child) => /^idleanimationstate$/i.test(child.keyword))) ??
  readStateAnimation(parsed, states[0]);

const listDrawBlocks = (block: SageBlock): SageBlock[] => [
  ...block.children.filter((child) => /^draw$/i.test(child.keyword)),
  ...block.children
    .filter((child) => WRAPPER.test(child.keyword))
    .flatMap((wrapper) => wrapper.children.filter((child) => /^draw$/i.test(child.keyword))),
];

const readStateModel = (lines: string[][] | undefined): { model?: string; written: boolean } => {
  const models = (lines ?? [])
    .map((values) => ({
      name: values[0],
      isExtra: values.slice(1).some((value) => /^extramesh:yes$/i.test(value)),
    }))
    .filter(({ name }) => !isNone(name));

  return {
    model: (models.find(({ isExtra }) => !isExtra) ?? models[0])?.name,
    written: (lines?.length ?? 0) > 0,
  };
};

const readStandingParticles = (parsed: SageDocument, states: SageBlock[]): StandingParticles[] =>
  states
    .filter((state) => {
      const conditions = (state.name ?? '').split(/\s+/).filter(Boolean);

      return /^defaultmodelconditionstate$/i.test(state.keyword) || conditions.every((each) => /^none$/i.test(each));
    })
    .flatMap((state) => readBlockFields(parsed, state).get('particlesysbone') ?? [])
    .flatMap(([bone, system, ...modifiers]) =>
      bone && system
        ? [
            {
              ...(!isNone(bone) && { bone }),
              system,
              followsBone: modifiers.some((modifier) => /^followbone$/i.test(modifier.split(':')[0])),
            },
          ]
        : [],
    );

const readDrawModule = (parsed: SageDocument, draw: SageBlock): DrawModule => {
  const fields = readBlockFields(parsed, draw);
  const states = draw.children.filter((child) => MODEL_STATE.test(child.keyword));
  const modelName = fields.get('modelname')?.[0]?.[0];
  const first = states[0] && readStateModel(readBlockFields(parsed, states[0]).get('model'));
  const model = isNone(modelName) ? first?.model : modelName;
  const stateModels = states.map((state) => readStateModel(readBlockFields(parsed, state).get('model')));

  return {
    type: draw.moduleType ?? '',
    model,
    offersModel: fields.has('modelname') || !!first?.written,
    isModelModule: !!model || stateModels.some((state) => !!state.model),
    startsHidden: /^yes$/i.test(fields.get('starthidden')?.at(-1)?.[0] ?? ''),
    ridesBone: !isNone(fields.get('attachtoboneinanothermodule')?.at(-1)?.[0]),
    isTainted: /^yes$/i.test(fields.get('taintedtree')?.at(-1)?.[0] ?? ''),
    animation: readIdleAnimation(parsed, draw, states),
    snowTextures: readSnowTextures(parsed, states, model),
    snowTexture: fields
      .get('weathertexture')
      ?.find(([weather, texture]) => /^snowy$/i.test(weather ?? '') && texture)?.[1],
    particles: readStandingParticles(parsed, states),
  };
};

const readTaggedPair = (values: readonly string[]): [number, number] => {
  const axis = (tag: string) => {
    for (let at = 0; at < values.length; at++) {
      const [found, value] = values[at].split(':');

      if (found.toLowerCase() === tag.toLowerCase() && value !== undefined) {
        const number = Number(value === '' ? values[at + 1] : value);

        return Number.isFinite(number) ? number : 0;
      }
    }
    return 0;
  };

  return [axis('X'), axis('Y')];
};

export const readPlacedDraws = (parsed: SageDocument, block: SageBlock): PlacedDraws => {
  const modules = listDrawBlocks(block).map((draw) => readDrawModule(parsed, draw));
  const anchorLine = readBlockFields(parsed, block).get('geometryrotationanchoroffset')?.at(-1);
  const anchor = anchorLine && readTaggedPair(anchorLine);
  const bodyAt = modules.findIndex((module) => module.model);
  const particles = modules.flatMap((module) => module.particles);
  const withParticles = particles.length ? { particles } : {};

  if (bodyAt < 0) {
    return {
      reason: modules.some((module) => module.offersModel)
        ? 'the model is NONE'
        : modules.length
          ? 'no drawing Draw module'
          : 'no Draw module',
      beside: [],
      anchor,
      ...withParticles,
    };
  }

  const body = modules[bodyAt];
  const beside =
    body.type.toLowerCase() === TREE_DRAW_MODULE.toLowerCase()
      ? []
      : modules
          .filter(
            (module, at) =>
              at !== bodyAt && module.isModelModule && !module.startsHidden && !module.ridesBone && module.model,
          )
          .map((module) => ({
            model: module.model!,
            isFloor: module.type.toLowerCase() === FLOOR_DRAW_MODULE.toLowerCase(),
            ...(module.snowTexture && { snowTexture: module.snowTexture }),
          }));

  const trees = modules.filter((module) => module.type.toLowerCase() === TREE_DRAW_MODULE.toLowerCase());

  return {
    body: body.model,
    beside,
    anchor,
    sways: trees.length > 0,
    isTainted: trees.some((module) => module.isTainted),
    animation: body.animation ?? modules.find((module) => module.animation)?.animation,
    ...(body.snowTextures && { snowTextures: body.snowTextures }),
    ...withParticles,
  };
};
