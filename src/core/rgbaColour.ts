export interface RgbaColour {
  red: number;
  green: number;
  blue: number;
  alpha: number;
}

export interface HsvColour {
  hue: number;
  saturation: number;
  value: number;
}

export type ChannelScale = 1 | 255;

const FRACTION_PLACES = 1000;

const clampUnit = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

export const isSameColour = (a: RgbaColour, b: RgbaColour): boolean =>
  a.red === b.red && a.green === b.green && a.blue === b.blue && a.alpha === b.alpha;

export const clampColour = ({ red, green, blue, alpha }: RgbaColour): RgbaColour => ({
  red: clampUnit(red),
  green: clampUnit(green),
  blue: clampUnit(blue),
  alpha: clampUnit(alpha),
});

export const convertHsvToRgb = ({ hue, saturation, value }: HsvColour): Omit<RgbaColour, 'alpha'> => {
  const sector = (((hue % 360) + 360) % 360) / 60;
  const channel = (offset: number) => {
    const at = (offset + sector) % 6;

    return value - value * saturation * Math.max(0, Math.min(at, 4 - at, 1));
  };

  return { red: channel(5), green: channel(3), blue: channel(1) };
};

export const convertRgbToHsv = (colour: RgbaColour, previous?: HsvColour): HsvColour => {
  const { red, green, blue } = clampColour(colour);
  const max = Math.max(red, green, blue);
  const range = max - Math.min(red, green, blue);
  const saturation = max === 0 ? (previous?.saturation ?? 0) : range / max;
  let hue = previous?.hue ?? 0;

  if (range > 0) {
    const sector =
      max === red ? (green - blue) / range + (green < blue ? 6 : 0)
      : max === green ? (blue - red) / range + 2
      : (red - green) / range + 4;

    hue = sector * 60;
  }
  return { hue, saturation, value: max };
};

export const readHexColour = (text: string): RgbaColour | undefined => {
  const digits = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text.trim())?.[1];

  if (!digits) {
    return undefined;
  }

  const width = digits.length <= 4 ? 1 : 2;
  const channels = Array.from({ length: digits.length / width }, (_, index) =>
    parseInt(digits.slice(index * width, index * width + width).repeat(3 - width), 16) / 255,
  );

  return { red: channels[0], green: channels[1], blue: channels[2], alpha: channels[3] ?? 1 };
};

export const formatHexColour = (colour: RgbaColour, hasAlpha: boolean): string => {
  const { red, green, blue, alpha } = clampColour(colour);

  return `#${[red, green, blue, ...(hasAlpha ? [alpha] : [])]
    .map((channel) => Math.round(channel * 255).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
};

export const roundToScale = (channel: number, scale: ChannelScale): number => {
  const steps = scale === 255 ? 255 : FRACTION_PLACES;

  return Math.round(channel * steps) / steps;
};

export const formatCssColour = (colour: RgbaColour): string => {
  const { red, green, blue, alpha } = clampColour(colour);

  return `rgba(${Math.round(red * 255)}, ${Math.round(green * 255)}, ${Math.round(blue * 255)}, ${Math.round(alpha * 1000) / 1000})`;
};
