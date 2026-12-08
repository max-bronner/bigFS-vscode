export interface W3dStructWriter {
  u8(value: number): W3dStructWriter;
  u16(value: number): W3dStructWriter;
  u32(value: number): W3dStructWriter;
  i32(value: number): W3dStructWriter;
  f32(value: number): W3dStructWriter;
  name(name: string, length: number): W3dStructWriter;
  raw(bytes: Uint8Array): W3dStructWriter;
  bytes(): Uint8Array;
}

export const createW3dStructWriter = (): W3dStructWriter => {
  let buffer = new Uint8Array(256);
  let view = new DataView(buffer.buffer);
  let length = 0;
  const reserve = (count: number) => {
    if (length + count > buffer.length) {
      const grown = new Uint8Array(Math.max(buffer.length * 2, length + count));

      grown.set(buffer);
      buffer = grown;
      view = new DataView(buffer.buffer);
    }
    const at = length;

    length += count;
    return at;
  };
  const writer: W3dStructWriter = {
    u8: (value) => {
      const at = reserve(1);

      view.setUint8(at, value);
      return writer;
    },
    u16: (value) => {
      const at = reserve(2);

      view.setUint16(at, value, true);
      return writer;
    },
    u32: (value) => {
      const at = reserve(4);

      view.setUint32(at, value >>> 0, true);
      return writer;
    },
    i32: (value) => {
      const at = reserve(4);

      view.setInt32(at, value, true);
      return writer;
    },
    f32: (value) => {
      const at = reserve(4);

      view.setFloat32(at, value, true);
      return writer;
    },
    name: (name, size) => {
      const at = reserve(size);
      const text = name.slice(0, size - 1);

      for (let index = 0; index < text.length; index++) {
        buffer[at + index] = text.charCodeAt(index) & 0xff;
      }
      return writer;
    },
    raw: (bytes) => {
      const at = reserve(bytes.length);

      buffer.set(bytes, at);
      return writer;
    },
    bytes: () => buffer.slice(0, length),
  };

  return writer;
};
