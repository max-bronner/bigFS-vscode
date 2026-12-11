const LINEAR = Float64Array.from({ length: 256 }, (_, value) => {
  const unit = value / 255;

  return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
});

const toSrgb = (linear: number): number => {
  const clamped = Math.max(0, linear);

  return 255 * (clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055);
};

export const rgbToOklab = (red: number, green: number, blue: number, out: Float64Array | number[]): void => {
  const r = LINEAR[red];
  const g = LINEAR[green];
  const b = LINEAR[blue];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
};

export const oklabToRgb = (lightness: number, a: number, b: number, out: Uint8Array, offset: number): void => {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;

  out[offset] = Math.max(0, Math.min(255, Math.round(toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s))));
  out[offset + 1] = Math.max(0, Math.min(255, Math.round(toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s))));
  out[offset + 2] = Math.max(0, Math.min(255, Math.round(toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s))));
};
