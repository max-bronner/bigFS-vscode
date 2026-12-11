import type { RgbaImage } from '../../formats/texture/textureTools';

export interface ImageAdjustments {
  brightness: number;
  contrast: number;
  saturation: number;
  hue: number;
  inputBlack: number;
  inputWhite: number;
  gamma: number;
  outputBlack: number;
  outputWhite: number;
}

export const NEUTRAL_ADJUSTMENTS: ImageAdjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  hue: 0,
  inputBlack: 0,
  inputWhite: 255,
  gamma: 1,
  outputBlack: 0,
  outputWhite: 255,
};

const buildTable = (adjustments: ImageAdjustments): Float64Array => {
  const { brightness, contrast, inputBlack, inputWhite, gamma, outputBlack, outputWhite } = adjustments;
  const range = Math.max(1, inputWhite - inputBlack);
  const slope = contrast >= 0 ? 1 / Math.max(0.01, 1 - contrast) : 1 + contrast;

  return Float64Array.from({ length: 256 }, (_, value) => {
    const leveled = Math.min(1, Math.max(0, (value - inputBlack) / range)) ** (1 / Math.max(0.01, gamma));
    const output = (outputBlack + leveled * (outputWhite - outputBlack)) / 255;

    return (output + brightness - 0.5) * slope + 0.5;
  });
};

export const adjustImage = (image: RgbaImage, adjustments: ImageAdjustments): RgbaImage => {
  const table = buildTable(adjustments);
  const out = new Uint8Array(image.pixels);
  const saturation = 1 + adjustments.saturation;
  const angle = (adjustments.hue * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const turn = [
    [0.213 + 0.787 * cos - 0.213 * sin, 0.715 - 0.715 * cos - 0.715 * sin, 0.072 - 0.072 * cos + 0.928 * sin],
    [0.213 - 0.213 * cos + 0.143 * sin, 0.715 + 0.285 * cos + 0.14 * sin, 0.072 - 0.072 * cos - 0.283 * sin],
    [0.213 - 0.213 * cos - 0.787 * sin, 0.715 - 0.715 * cos + 0.715 * sin, 0.072 + 0.928 * cos + 0.072 * sin],
  ];
  const isColourChanged = saturation !== 1 || adjustments.hue % 360 !== 0;

  for (let at = 0; at < out.length; at += 4) {
    let red = table[out[at]];
    let green = table[out[at + 1]];
    let blue = table[out[at + 2]];

    if (isColourChanged) {
      const luma = 0.213 * red + 0.715 * green + 0.072 * blue;

      red = luma + (red - luma) * saturation;
      green = luma + (green - luma) * saturation;
      blue = luma + (blue - luma) * saturation;
      [red, green, blue] = turn.map(([r, g, b]) => r * red + g * green + b * blue);
    }
    out[at] = Math.max(0, Math.min(255, Math.round(red * 255)));
    out[at + 1] = Math.max(0, Math.min(255, Math.round(green * 255)));
    out[at + 2] = Math.max(0, Math.min(255, Math.round(blue * 255)));
  }
  return { width: image.width, height: image.height, pixels: out };
};
