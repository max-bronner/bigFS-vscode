import { createByteReader } from "../../core/byteReader";
import { fromCodeUnits } from "../../core/windows1252";
import { l10n } from '../../core/l10n';

export const POWER_SLOTS = 15;

const MAGIC = "ALAE";
const CONTAINER_V1 = "1STR";
const CONTAINER_V2 = "2STR";
const RECORD_VERSION = 8;
const LONG_STRING = 0xff;
const MIN_BLING_BYTES = 5;

export interface CahPower {
  button: string;
  level: number;
  slot: number;
}

export interface CahBling {
  group: string;
  index: number;
}

export interface CahRecord {
  version: number;
  objectId: number;
  name: string;
  classIndex: number;
  subclassIndex: number;
  reserved: [number, number];
  colors: [number, number, number];
  powers: CahPower[];
  blings: CahBling[];
  id?: string;
  isSystem?: boolean;
  storedCrc?: number;
}

export interface ParsedCah {
  record: CahRecord;
  crcMatches: boolean;
  trailing: number;
}

export const createEmptyCahRecord = (): CahRecord => ({
  version: RECORD_VERSION,
  objectId: 0,
  name: "",
  classIndex: 0,
  subclassIndex: 0,
  reserved: [0, 0],
  colors: [0xffffffff, 0xff707070, 0xffffffff],
  powers: Array.from({ length: POWER_SLOTS }, () => ({
    button: "",
    level: 0,
    slot: 0,
  })),
  blings: [],
  id: "",
  isSystem: false,
});

export const cloneCahRecord = (record: CahRecord): CahRecord => ({
  ...record,
  reserved: [...record.reserved],
  colors: [...record.colors],
  powers: record.powers.map((power) => ({ ...power })),
  blings: record.blings.map((bling) => ({ ...bling })),
});

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);

  for (let byte = 0; byte < 256; byte++) {
    let value = byte;

    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    }
    table[byte] = value >>> 0;
  }
  return table;
})();

export class Crc32 {
  private state = 0xffffffff;

  public update(bytes: ArrayLike<number>): void {
    for (let at = 0; at < bytes.length; at++) {
      this.state =
        CRC_TABLE[(this.state ^ bytes[at]) & 0xff] ^ (this.state >>> 8);
    }
  }

  public finish(): number {
    return ~this.state >>> 0;
  }
}

const u32Bytes = (value: number): number[] => [
  value & 0xff,
  (value >>> 8) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 24) & 0xff,
];

const cutAtNul = (text: string): string => {
  const end = text.indexOf("\0");

  return end < 0 ? text : text.slice(0, end);
};

const latin1Bytes = (text: string): number[] =>
  Array.from(text, (char) => char.charCodeAt(0) & 0xff);

export const computeCahCrc = (record: CahRecord): number => {
  const crc = new Crc32();

  crc.update(u32Bytes(record.objectId));
  crc.update(new TextEncoder().encode(cutAtNul(record.name)));
  crc.update(u32Bytes(record.classIndex));
  crc.update(u32Bytes(record.subclassIndex));
  for (const word of [...record.reserved, ...record.colors]) {
    crc.update(u32Bytes(word));
  }
  for (const power of record.powers) {
    crc.update(latin1Bytes(cutAtNul(power.button)));
    crc.update(u32Bytes(power.level));
    crc.update(u32Bytes(power.slot));
  }
  crc.update(u32Bytes(record.blings.length));
  for (const bling of record.blings) {
    crc.update(latin1Bytes(cutAtNul(bling.group)));
    crc.update(u32Bytes(bling.index));
  }
  crc.update([record.isSystem ? 1 : 0]);
  return crc.finish();
};

const createCahReader = (bytes: Uint8Array) => {
  let what = "";
  const reader = createByteReader(bytes, true, {
    describeOverrun: (offset) =>
      l10n.t('The {0} at byte {1} runs past the end of the file', what, offset),
  });
  const take = (label: string, length: number): Uint8Array => {
    what = label;
    return reader.bytes(length);
  };
  const u8 = (label: string): number => {
    what = label;
    return reader.u8();
  };
  const u32 = (label: string): number => {
    what = label;
    return reader.u32();
  };
  const length = (label: string): number => {
    const short = u8(label);

    return short === LONG_STRING ? u32(label) : short;
  };

  return {
    get at() {
      return reader.offset;
    },
    get remaining() {
      return reader.remaining;
    },
    u8,
    u32,
    tag: (label: string): string => String.fromCharCode(...take(label, 4)),
    ascii: (label: string): string =>
      fromCodeUnits(take(label, length(label))),
    wide: (label: string): string => {
      const units = length(label);
      const raw = take(label, units * 2);
      const text: string[] = [];

      for (let at = 0; at < raw.length; at += 2) {
        text.push(String.fromCharCode(raw[at] | (raw[at + 1] << 8)));
      }
      return text.join("");
    },
  };
};

export const parseCah = (bytes: Uint8Array): ParsedCah => {
  const reader = createCahReader(bytes);

  if (reader.tag(l10n.t('container magic')) !== MAGIC) {
    throw new Error(l10n.t('Not a hero file: bad container magic'));
  }

  const container = reader.tag(l10n.t('container tag'));
  let containerVersion = 0;

  if (container === CONTAINER_V2) {
    containerVersion = reader.u32(l10n.t('container version'));
  } else if (container !== CONTAINER_V1) {
    throw new Error(l10n.t('Not a hero file: bad container tag'));
  }
  if (containerVersion > 1) {
    throw new Error(l10n.t('Unsupported container version {0}', containerVersion));
  }
  if (reader.u32(l10n.t('tagged flag')) !== 0) {
    throw new Error(l10n.t('A tagged container is not supported'));
  }

  const version = reader.u8(l10n.t('record version'));

  if (version < 1 || version > RECORD_VERSION) {
    throw new Error(l10n.t('Unsupported record version {0}', version));
  }

  const record = createEmptyCahRecord();

  record.version = version;
  record.objectId = reader.u32(l10n.t('object id'));
  record.name = reader.wide("name");
  record.classIndex = reader.u32(l10n.t('class index'));
  record.subclassIndex = reader.u32(l10n.t('subclass index'));
  record.reserved = [reader.u32(l10n.t('reserved word')), reader.u32(l10n.t('reserved word'))];
  record.colors = [
    reader.u32("colour"),
    reader.u32("colour"),
    reader.u32("colour"),
  ];
  record.powers = [];
  for (let slot = 0; slot < POWER_SLOTS; slot++) {
    record.powers.push({
      button: reader.ascii(l10n.t('power button')),
      level: reader.u32(l10n.t('power level')),
      slot: reader.u32(l10n.t('power slot')),
    });
  }

  const count = reader.u32(l10n.t('bling count'));

  if (count > Math.floor(reader.remaining / MIN_BLING_BYTES)) {
    throw new Error(
      l10n.t('The bling list at byte {0} claims {1} entries but only {2} bytes follow', reader.at, count, reader.remaining),
    );
  }
  record.blings = [];
  for (let entry = 0; entry < count; entry++) {
    const offset = reader.at;
    const group = reader.ascii(l10n.t('bling group'));

    if (!group) {
      throw new Error(l10n.t('Empty bling group name at byte {0}', offset));
    }
    record.blings.push({ group, index: reader.u32(l10n.t('bling index')) });
  }

  record.id = version > 6 ? reader.ascii(l10n.t('hero id')) : undefined;
  record.isSystem = version > 7 ? reader.u8(l10n.t('system flag')) !== 0 : undefined;
  record.storedCrc = version > 7 ? reader.u32("checksum") : undefined;

  return {
    record,
    crcMatches:
      record.storedCrc === undefined ||
      record.storedCrc === computeCahCrc(record),
    trailing: reader.remaining,
  };
};

const writeLength = (out: number[], length: number): void => {
  if (length < LONG_STRING) {
    out.push(length);
  } else {
    out.push(LONG_STRING, ...u32Bytes(length));
  }
};

const writeAscii = (out: number[], text: string): void => {
  writeLength(out, text.length);
  out.push(...latin1Bytes(text));
};

export const writeCah = (record: CahRecord): Uint8Array => {
  const out: number[] = [];

  out.push(...latin1Bytes(MAGIC), ...latin1Bytes(CONTAINER_V2));
  out.push(...u32Bytes(1), ...u32Bytes(0), RECORD_VERSION);
  out.push(...u32Bytes(record.objectId));
  writeLength(out, record.name.length);
  for (let at = 0; at < record.name.length; at++) {
    const unit = record.name.charCodeAt(at);

    out.push(unit & 0xff, unit >>> 8);
  }
  out.push(...u32Bytes(record.classIndex), ...u32Bytes(record.subclassIndex));
  for (const word of [...record.reserved, ...record.colors]) {
    out.push(...u32Bytes(word));
  }
  for (const power of record.powers) {
    writeAscii(out, power.button);
    out.push(...u32Bytes(power.level), ...u32Bytes(power.slot));
  }
  out.push(...u32Bytes(record.blings.length));
  for (const bling of record.blings) {
    writeAscii(out, bling.group);
    out.push(...u32Bytes(bling.index));
  }
  writeAscii(out, record.id ?? "");
  out.push(record.isSystem ? 1 : 0, ...u32Bytes(computeCahCrc(record)));
  return Uint8Array.from(out);
};

export const describeCahRecordProblem = (record: CahRecord): string | undefined => {
  if (record.powers.length !== POWER_SLOTS) {
    return l10n.t('A hero has {0} power slots', POWER_SLOTS);
  }
  if (record.blings.some((bling) => !bling.group)) {
    return l10n.t('A bling needs a group name; the game refuses an empty one');
  }

  const wide = [record.id ?? "", ...record.powers.map((p) => p.button)].concat(
    record.blings.map((bling) => bling.group),
  );

  return wide.some((text) => /[^\0-\xff]/.test(text))
    ? l10n.t('Names are stored one byte per character, so they cannot hold characters beyond Latin-1')
    : undefined;
};
