import { decodeDds, decodeTga, readDdsLayout, type RgbaImage } from '../../../formats/texture/textureTools';

const MAX_PIXELS = 4096;

export const getAverageColour = (image: RgbaImage): [number, number, number] | undefined => {
  const pixels = image.width * image.height;
  const step = Math.max(1, Math.floor(pixels / MAX_PIXELS));
  const sum = [0, 0, 0];
  let counted = 0;

  for (let at = 0; at < pixels && at * 4 + 3 < image.pixels.length; at += step) {
    if (image.pixels[at * 4 + 3] < 128) {
      continue;
    }
    sum[0] += image.pixels[at * 4];
    sum[1] += image.pixels[at * 4 + 1];
    sum[2] += image.pixels[at * 4 + 2];
    counted++;
  }
  return counted ? (sum.map((channel) => Math.round(channel / counted)) as [number, number, number]) : undefined;
};

const MEASURED_SIZE = 16;

const findMeasuredLevel = (bytes: Uint8Array): { width: number; height: number } => {
  const { levelCount } = readDdsLayout(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let [width, height] = [view.getUint32(16, true), view.getUint32(12, true)];
  let found = { width, height };

  for (let level = 0; level < levelCount; level++) {
    if (width >= MEASURED_SIZE && height >= MEASURED_SIZE) {
      found = { width, height };
    }
    width = Math.max(1, width >> 1);
    height = Math.max(1, height >> 1);
  }
  return found;
};

type Colour = [number, number, number];

export interface TextureColours {
  colour: Colour;
  tones: [Colour, Colour];
}

const TONE_ROUNDS = 8;

const getDistance = (a: Colour, b: Colour) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const getMean = (colours: readonly Colour[]): Colour => [0, 1, 2].map((channel) => colours.reduce((sum, colour) => sum + colour[channel], 0) / colours.length) as Colour;
const getFurthest = (colours: readonly Colour[], from: Colour): Colour => colours.reduce((best, colour) => (getDistance(colour, from) > getDistance(best, from) ? colour : best));

const getTones = ({ width, height, pixels }: RgbaImage, colour: Colour): [Colour, Colour] => {
  const [across, down] = [Math.max(1, Math.floor(width / MEASURED_SIZE)), Math.max(1, Math.floor(height / MEASURED_SIZE))];
  const blocks: Colour[] = [];

  for (let top = 0; top + down <= height; top += down) {
    for (let left = 0; left + across <= width; left += across) {
      const block: Colour[] = [];

      for (let y = top; y < top + down; y++) {
        for (let x = left; x < left + across; x++) {
          const at = (y * width + x) * 4;

          block.push([pixels[at], pixels[at + 1], pixels[at + 2]]);
        }
      }
      blocks.push(getMean(block));
    }
  }
  let one = getFurthest(blocks, colour);
  let other = getFurthest(blocks, one);

  for (let round = 0; round < TONE_ROUNDS; round++) {
    const near = blocks.filter((block) => getDistance(block, one) <= getDistance(block, other));

    if (near.length === blocks.length || !near.length) {
      break;
    }
    const far = blocks.filter((block) => getDistance(block, one) > getDistance(block, other));

    [one, other] = [getMean(near), getMean(far)];
  }
  const tones = [one, other].map((tone) => tone.map(Math.round) as Colour).sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]);

  return [tones[0], tones[1]];
};

export const measureTextureColours = (bytes: Uint8Array): TextureColours | undefined => {
  try {
    const isDds = bytes.length > 4 && bytes[0] === 0x44 && bytes[1] === 0x44 && bytes[2] === 0x53 && bytes[3] === 0x20;
    const measured = isDds ? findMeasuredLevel(bytes) : undefined;
    const { levels } = measured ? decodeDds(bytes, (width, height) => width === measured.width && height === measured.height) : decodeTga(bytes);
    const level = [...levels].reverse().find((each) => each.width >= MEASURED_SIZE && each.height >= MEASURED_SIZE) ?? levels[0];
    const colour = level && getAverageColour(level);

    return colour && { colour, tones: getTones(level, colour) };
  } catch {
    return undefined;
  }
};

export interface ColourTone {
  hue: number;
  saturation: number;
  lightness: number;
}

export const describeColour = ([red, green, blue]: readonly [number, number, number]): ColourTone => {
  const [r, g, b] = [red / 255, green / 255, blue / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const chroma = max - min;
  const saturation = chroma === 0 ? 0 : chroma / (1 - Math.abs(2 * lightness - 1));
  let hue = 0;

  if (chroma > 0) {
    hue = max === r ? ((g - b) / chroma) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    hue = (hue * 60 + 360) % 360;
  }
  return { hue, saturation, lightness };
};
