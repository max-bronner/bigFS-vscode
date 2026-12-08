import { formatColorValue, parseColorValue } from '../../formats/ini/sageIniColors';
import type { ColorValue, SageColor } from '../../formats/ini/sageIniColors';

export interface CoordParts {
  x: string;
  y: string;
  z: string;
}

const NUMBER = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)`;
const COORD = new RegExp(String.raw`^(\s*X:\s*)(${NUMBER})(\s+Y:\s*)(${NUMBER})(\s+Z:\s*)(${NUMBER})(\s*)$`, 'i');

const tokenize = (text: string) => [...text.matchAll(/\S+/g)].map((match) => ({ text: match[0], start: match.index, end: match.index + match[0].length }));

export const readColorText = (text: string): ColorValue | undefined => parseColorValue(tokenize(text));

export const writeColorText = (text: string, value: ColorValue, color: SageColor): string => {
  const { start, end, text: channels } = formatColorValue(text, value, color);

  return `${text.slice(0, start)}${channels}${text.slice(end)}`;
};

export const readCoordText = (text: string): CoordParts | undefined => {
  const match = COORD.exec(text);

  return match ? { x: match[2], y: match[4], z: match[6] } : undefined;
};

export const writeCoordText = (text: string, parts: CoordParts): string => text.replace(COORD, (_, ...groups: string[]) => `${groups[0]}${parts.x}${groups[2]}${parts.y}${groups[4]}${parts.z}${groups[6]}`);
