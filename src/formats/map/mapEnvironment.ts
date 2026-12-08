import { createByteReader, type ByteReader } from '../../core/byteReader';
import { decodeWindows1252 } from '../../core/windows1252';
import { l10n } from '../../core/l10n';

export interface MapEnvironment {
  waterMaxAlphaDepth: number | undefined;
  deepWaterAlpha: number | undefined;
  isMacroTextureStretched: boolean;
  macroTexture: string;
  cloudTexture: string;
}

const MIN_VERSION = 2;
const MAX_VERSION = 3;
const WATER_ALPHA_FROM_VERSION = 3;

const readString = (reader: ByteReader): string =>
  decodeWindows1252(reader.bytes(reader.u16()));

export const readEnvironment = (
  body: Uint8Array,
  start: number,
  end: number,
  version: number,
): MapEnvironment => {
  if (version < MIN_VERSION || version > MAX_VERSION) {
    throw new Error(l10n.t('version {0} is not one this reader knows', version));
  }

  const reader = createByteReader(body, true, {
    start,
    end,
    describeOverrun: (offset) => l10n.t('ends early at {0}', offset),
  });
  const hasWater = version >= WATER_ALPHA_FROM_VERSION;
  const waterMaxAlphaDepth = hasWater ? reader.f32() : undefined;
  const deepWaterAlpha = hasWater ? reader.f32() : undefined;
  const stretched = reader.u8();

  if (stretched > 1) {
    throw new Error(l10n.t('macro stretch byte {0} at {1}', stretched, reader.offset - 1));
  }

  const macroTexture = readString(reader);
  const cloudTexture = readString(reader);

  if (reader.remaining) {
    throw new Error(l10n.t('{0} bytes left at {1}', reader.remaining, reader.offset));
  }
  return {
    waterMaxAlphaDepth,
    deepWaterAlpha,
    isMacroTextureStretched: stretched === 1,
    macroTexture,
    cloudTexture,
  };
};
