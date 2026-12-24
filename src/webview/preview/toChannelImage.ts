export const toChannelImage = (
  { width, height, pixels }: { width: number; height: number; pixels: Uint8Array | Uint8ClampedArray },
  channels: string,
): ImageData => {
  const image = new ImageData(width, height);
  const data = image.data;

  if (channels === 'alpha') {
    for (let at = 0; at < data.length; at += 4) {
      data[at] = data[at + 1] = data[at + 2] = pixels[at + 3];
      data[at + 3] = 255;
    }
    return image;
  }
  data.set(pixels.subarray(0, data.length));
  if (channels === 'rgb') {
    for (let at = 3; at < data.length; at += 4) {
      data[at] = 255;
    }
  }
  return image;
};
