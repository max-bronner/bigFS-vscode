type Transform = (real: Float64Array, imaginary: Float64Array, isInverse: boolean) => void;

const isPowerOfTwo = (length: number) => (length & (length - 1)) === 0;

const createRadix2 = (length: number): Transform => {
  const cosines = new Float64Array(length / 2);
  const sines = new Float64Array(length / 2);
  const reversed = new Uint32Array(length);
  const bits = Math.log2(length);

  for (let index = 0; index < length / 2; index++) {
    cosines[index] = Math.cos((2 * Math.PI * index) / length);
    sines[index] = Math.sin((2 * Math.PI * index) / length);
  }
  for (let index = 0; index < length; index++) {
    let value = 0;

    for (let bit = 0; bit < bits; bit++) {
      value |= ((index >> bit) & 1) << (bits - 1 - bit);
    }
    reversed[index] = value;
  }
  return (real, imaginary, isInverse) => {
    for (let index = 0; index < length; index++) {
      const other = reversed[index];

      if (other > index) {
        [real[index], real[other]] = [real[other], real[index]];
        [imaginary[index], imaginary[other]] = [imaginary[other], imaginary[index]];
      }
    }
    const sign = isInverse ? 1 : -1;

    for (let size = 2; size <= length; size *= 2) {
      const half = size / 2;
      const step = length / size;

      for (let start = 0; start < length; start += size) {
        for (let offset = 0; offset < half; offset++) {
          const cos = cosines[offset * step];
          const sin = sign * sines[offset * step];
          const a = start + offset;
          const b = a + half;
          const re = real[b] * cos - imaginary[b] * sin;
          const im = real[b] * sin + imaginary[b] * cos;

          real[b] = real[a] - re;
          imaginary[b] = imaginary[a] - im;
          real[a] += re;
          imaginary[a] += im;
        }
      }
    }
  };
};

const createBluestein = (length: number): Transform => {
  let size = 1;

  while (size < 2 * length - 1) {
    size *= 2;
  }
  const inner = createRadix2(size);
  const chirpReal = new Float64Array(length);
  const chirpImaginary = new Float64Array(length);

  for (let index = 0; index < length; index++) {
    const angle = (Math.PI * ((index * index) % (2 * length))) / length;

    chirpReal[index] = Math.cos(angle);
    chirpImaginary[index] = Math.sin(angle);
  }
  const kernelReal = new Float64Array(size);
  const kernelImaginary = new Float64Array(size);

  kernelReal[0] = chirpReal[0];
  kernelImaginary[0] = chirpImaginary[0];
  for (let index = 1; index < length; index++) {
    kernelReal[index] = kernelReal[size - index] = chirpReal[index];
    kernelImaginary[index] = kernelImaginary[size - index] = chirpImaginary[index];
  }
  inner(kernelReal, kernelImaginary, false);
  const workReal = new Float64Array(size);
  const workImaginary = new Float64Array(size);

  return (real, imaginary, isInverse) => {
    const sign = isInverse ? -1 : 1;

    workReal.fill(0);
    workImaginary.fill(0);
    for (let index = 0; index < length; index++) {
      const cos = chirpReal[index];
      const sin = -sign * chirpImaginary[index];

      workReal[index] = real[index] * cos - imaginary[index] * sin;
      workImaginary[index] = real[index] * sin + imaginary[index] * cos;
    }
    inner(workReal, workImaginary, false);
    for (let index = 0; index < size; index++) {
      const re = workReal[index];
      const kernelIm = sign * kernelImaginary[index];

      workReal[index] = re * kernelReal[index] - workImaginary[index] * kernelIm;
      workImaginary[index] = re * kernelIm + workImaginary[index] * kernelReal[index];
    }
    inner(workReal, workImaginary, true);
    for (let index = 0; index < length; index++) {
      const cos = chirpReal[index];
      const sin = -sign * chirpImaginary[index];
      const re = workReal[index] / size;
      const im = workImaginary[index] / size;

      real[index] = re * cos - im * sin;
      imaginary[index] = re * sin + im * cos;
    }
  };
};

const transforms = new Map<number, Transform>();

const getTransform = (length: number): Transform => {
  let transform = transforms.get(length);

  if (!transform) {
    transform = length === 1 ? () => {} : isPowerOfTwo(length) ? createRadix2(length) : createBluestein(length);
    transforms.set(length, transform);
  }
  return transform;
};

export const transformFourier2d = (real: Float64Array, imaginary: Float64Array, width: number, height: number, isInverse: boolean): void => {
  const rowTransform = getTransform(width);
  const columnTransform = getTransform(height);
  const rowReal = new Float64Array(width);
  const rowImaginary = new Float64Array(width);

  for (let y = 0; y < height; y++) {
    rowReal.set(real.subarray(y * width, (y + 1) * width));
    rowImaginary.set(imaginary.subarray(y * width, (y + 1) * width));
    rowTransform(rowReal, rowImaginary, isInverse);
    real.set(rowReal, y * width);
    imaginary.set(rowImaginary, y * width);
  }
  const columnReal = new Float64Array(height);
  const columnImaginary = new Float64Array(height);
  const scale = isInverse ? 1 / (width * height) : 1;

  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      columnReal[y] = real[y * width + x];
      columnImaginary[y] = imaginary[y * width + x];
    }
    columnTransform(columnReal, columnImaginary, isInverse);
    for (let y = 0; y < height; y++) {
      real[y * width + x] = columnReal[y] * scale;
      imaginary[y * width + x] = columnImaginary[y] * scale;
    }
  }
};
