import { joinBytes } from '../../core/joinBytes';
import { l10n } from '../../core/l10n';
import { encodeWindows1252 } from '../../core/windows1252';

export interface PayloadWriter {
  u8(value: number): void;
  u16(value: number): void;
  u32(value: number): void;
  f32(value: number): void;
  string(text: string): void;
  bytes(data: Uint8Array): void;
  points(points: readonly (readonly [number, number])[]): void;
  finish(): Uint8Array;
}

export const createPayloadWriter = (): PayloadWriter => {
  const parts: Uint8Array[] = [];
  const word = (size: number, write: (view: DataView) => void) => {
    const bytes = new Uint8Array(size);

    write(new DataView(bytes.buffer));
    parts.push(bytes);
  };
  const writer: PayloadWriter = {
    u8: (value) => parts.push(Uint8Array.of(value & 255)),
    u16: (value) => word(2, (view) => view.setUint16(0, value, true)),
    u32: (value) => word(4, (view) => view.setUint32(0, value >>> 0, true)),
    f32: (value) => word(4, (view) => view.setFloat32(0, value, true)),
    string: (text) => {
      const bytes = encodeWindows1252(text);

      if (bytes.length > 0xffff) {
        throw new Error(l10n.t('A map string holds up to 65,535 characters'));
      }
      writer.u16(bytes.length);
      parts.push(bytes);
    },
    bytes: (data) => parts.push(data),
    points: (points) => {
      writer.u32(points.length);
      points.forEach(([x, y]) => {
        writer.f32(x);
        writer.f32(y);
      });
    },
    finish: () => joinBytes(parts),
  };

  return writer;
};
