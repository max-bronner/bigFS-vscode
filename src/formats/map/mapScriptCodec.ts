import { encodeWindows1252 } from '../../core/windows1252';
import { listAllChunks, type MapFile, type MapScriptCall, type MapScriptNode } from './mapFile';

export type InternName = (name: string) => number;

const createBytes = () => {
  const out: number[] = [];
  const scratch = new DataView(new ArrayBuffer(4));
  const bytes = {
    u8: (value: number) => out.push(value & 255),
    u16: (value: number) => out.push(value & 255, (value >>> 8) & 255),
    u32: (value: number) => out.push(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255),
    f32: (value: number) => {
      scratch.setFloat32(0, value, true);
      bytes.u32(scratch.getUint32(0, true));
    },
    text: (value: string) => {
      const encoded = encodeWindows1252(value);

      bytes.u16(encoded.length);
      bytes.raw(encoded);
    },
    raw: (value: ArrayLike<number>) => {
      for (let index = 0; index < value.length; index++) {
        out.push(value[index]);
      }
    },
    done: () => Uint8Array.from(out),
  };

  return bytes;
};

const writeChunk = (intern: InternName, name: string, version: number, payload: Uint8Array): Uint8Array => {
  const bytes = createBytes();

  bytes.u32(intern(name));
  bytes.u16(version);
  bytes.u32(payload.length);
  bytes.raw(payload);
  return bytes.done();
};

const getNameKey = (names: ReadonlyMap<number, string>, intern: InternName, call: MapScriptCall): number => {
  const key = call.record!.nameKey;

  return names.get(key) === call.name || call.name === `#${key}` ? key : intern(call.name);
};

const writeCall = (names: ReadonlyMap<number, string>, intern: InternName, chunk: string, call: MapScriptCall): Uint8Array => {
  const record = call.record;

  if (!record) {
    throw new Error(`The call ${call.name} has no stored fields`);
  }

  const bytes = createBytes();

  bytes.u32(record.ordinal);
  bytes.u32((getNameKey(names, intern, call) << 8) | 3);
  bytes.u32(record.values.length);
  for (const value of record.values) {
    bytes.u32(value.type);
    if (value.position) {
      value.position.forEach(bytes.f32);
    } else {
      bytes.u32(value.int);
      bytes.f32(value.real);
      bytes.text(value.text);
    }
  }
  bytes.raw(record.trailer);
  return writeChunk(intern, chunk, record.version, bytes.done());
};

export const writeGroupFields = (node: Extract<MapScriptNode, { kind: 'group' }>): Uint8Array => {
  const bytes = createBytes();

  bytes.text(node.name);
  bytes.u8(node.active ? 1 : 0);
  bytes.u8(node.subroutine ? 1 : 0);
  return bytes.done();
};

export const writeScriptNode = (names: ReadonlyMap<number, string>, intern: InternName, node: MapScriptNode): Uint8Array => {
  const bytes = createBytes();

  if (!node.record) {
    throw new Error(`The script ${node.name} has no stored fields`);
  }
  if (node.kind === 'group') {
    bytes.raw(writeGroupFields(node));
    node.children.forEach((child) => bytes.raw(writeScriptNode(names, intern, child)));
    return writeChunk(intern, 'ScriptGroup', node.record.version, bytes.done());
  }
  bytes.text(node.name);
  bytes.text(node.comment);
  bytes.text(node.conditionComment ?? '');
  bytes.text(node.actionComment ?? '');
  for (const flag of [node.active, node.oneShot, ...['easy', 'normal', 'hard'].map((level) => node.difficulties.includes(level)), node.subroutine]) {
    bytes.u8(flag ? 1 : 0);
  }
  bytes.u32(node.delaySeconds ?? 0);

  const { sequence } = node;

  if (sequence) {
    bytes.u8(sequence.runSequentially ? 1 : 0);
    bytes.u8(sequence.loop ? 1 : 0);
    bytes.u32(sequence.loopCount);
    bytes.u8(sequence.targetIsUnit ? 1 : 0);
    bytes.text(sequence.target);
    if (sequence.phases !== undefined) {
      bytes.text(sequence.phases);
    }
  }
  node.conditions.forEach((and, at) => {
    const inner = createBytes();

    and.forEach((call) => inner.raw(writeCall(names, intern, 'Condition', call)));
    bytes.raw(writeChunk(intern, 'OrCondition', node.record!.orVersions?.[at] ?? node.record!.orVersions?.[0] ?? 1, inner.done()));
  });
  node.actions.forEach((call) => bytes.raw(writeCall(names, intern, 'ScriptAction', call)));
  node.actionsFalse.forEach((call) => bytes.raw(writeCall(names, intern, 'ScriptActionFalse', call)));
  return writeChunk(intern, 'Script', node.record.version, bytes.done());
};

export const createNameLookup = (names: ReadonlyMap<number, string>): InternName => {
  const indexes = new Map<string, number>();

  for (const [index, name] of names) {
    if (!indexes.has(name)) {
      indexes.set(name, index);
    }
  }
  return (name) => {
    const index = indexes.get(name);

    if (index === undefined) {
      throw new Error(`The map's name table has no ${name}`);
    }
    return index;
  };
};

export const encodeScriptLists = (map: MapFile): Uint8Array | undefined => {
  const root = listAllChunks(map.chunks).find((chunk) => chunk.name === 'PlayerScriptsList');

  if (!root?.children) {
    return undefined;
  }

  const intern = createNameLookup(map.names);
  const bytes = createBytes();

  map.scripts.forEach((list, slot) => {
    const inner = createBytes();

    list.forEach((node) => inner.raw(writeScriptNode(map.names, intern, node)));
    bytes.raw(writeChunk(intern, 'ScriptList', root.children![slot].version, inner.done()));
  });
  return bytes.done();
};
