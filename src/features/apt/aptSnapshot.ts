import { joinBytes } from '../../core/joinBytes';
import { l10n } from '../../core/l10n';
export interface PendingExport {
  movie: string;
  source: string;
  target: string;
  name: string;
  character: number;
}

export interface AptSnapshot {
  apt: Uint8Array;
  constBytes: Uint8Array;
  files: Map<string, Uint8Array>;
  pendingExports?: readonly PendingExport[];
}

export const packSnapshot = (snapshot: AptSnapshot): Uint8Array => {
  const parts: Uint8Array[] = [];
  const word = (value: number) =>
    parts.push(new Uint8Array(new Uint32Array([value]).buffer));
  const blob = (bytes: Uint8Array) => {
    word(bytes.length);
    parts.push(bytes);
  };

  blob(snapshot.apt);
  blob(snapshot.constBytes);
  word(snapshot.files.size);
  for (const [name, bytes] of snapshot.files) {
    blob(new TextEncoder().encode(name));
    blob(bytes);
  }
  if (snapshot.pendingExports?.length) {
    blob(new TextEncoder().encode(JSON.stringify(snapshot.pendingExports)));
  }

  return joinBytes(parts);
};

export const unpackSnapshot = (bytes: Uint8Array): AptSnapshot => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const word = () => {
    const value = view.getUint32(at, true);

    at += 4;

    return value;
  };
  const blob = () => {
    const length = word();

    if (at + length > bytes.length) {
      throw new Error(l10n.t('The backup is cut short'));
    }

    at += length;

    return bytes.slice(at - length, at);
  };
  const apt = blob();
  const constBytes = blob();
  const files = new Map<string, Uint8Array>();

  for (let count = word(); count > 0; count--) {
    files.set(new TextDecoder().decode(blob()), blob());
  }

  const pendingExports: PendingExport[] = at < bytes.length ? JSON.parse(new TextDecoder().decode(blob())) : [];

  return { apt, constBytes, files, pendingExports };
};

export const pathsToRevert = (
  touched: ReadonlySet<string>,
  files: ReadonlyMap<string, Uint8Array>,
): string[] => [...touched].filter((path) => !files.has(path));
