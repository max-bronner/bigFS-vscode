import { resampleLanczos } from '../../core/resampleLanczos';
import { scaleXbrz } from '../../core/scaleXbrz';
import type { XbrzScale } from '../../core/scaleXbrz';
import type { ColourPlanes, ColourScaler } from './upscaleTexture';

export type UpscaleMethod = 'lanczos' | 'xbrz';

const scaleWithLanczos = (colour: ColourPlanes, scale: number): ColourPlanes => {
  const width = colour.width * scale;
  const height = colour.height * scale;
  const size = colour.width * colour.height;
  const data = new Float32Array(3 * width * height);

  for (let channel = 0; channel < 3; channel++) {
    const plane = { width: colour.width, height: colour.height, data: colour.data.subarray(channel * size, (channel + 1) * size) };

    data.set(resampleLanczos(plane, width, height, 'clamp').data, channel * width * height);
  }
  return { width, height, data };
};

const scaleWithXbrz = (colour: ColourPlanes, scale: XbrzScale): ColourPlanes => {
  const size = colour.width * colour.height;
  const packed = new Uint32Array(size);
  const toByte = (value: number) => Math.min(255, Math.max(0, Math.round(value * 255)));

  for (let at = 0; at < size; at++) {
    packed[at] = (toByte(colour.data[at]) << 16) | (toByte(colour.data[size + at]) << 8) | toByte(colour.data[2 * size + at]);
  }

  const scaled = scaleXbrz(packed, colour.width, colour.height, scale);
  const scaledSize = scaled.length;
  const data = new Float32Array(3 * scaledSize);

  for (let at = 0; at < scaledSize; at++) {
    data[at] = ((scaled[at] >> 16) & 0xff) / 255;
    data[scaledSize + at] = ((scaled[at] >> 8) & 0xff) / 255;
    data[2 * scaledSize + at] = (scaled[at] & 0xff) / 255;
  }
  return { width: colour.width * scale, height: colour.height * scale, data };
};

export const createScaler = (method: UpscaleMethod, scale: number): ColourScaler =>
  method === 'xbrz'
    ? { padding: 2, scale: (colour) => scaleWithXbrz(colour, Math.min(4, Math.max(2, scale)) as XbrzScale) }
    : { padding: 3, scale: (colour) => scaleWithLanczos(colour, scale) };
