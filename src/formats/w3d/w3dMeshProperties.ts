export const COLLISION_TYPES = [
  { id: "physical", bit: 0x10 },
  { id: "projectile", bit: 0x20 },
  { id: "vis", bit: 0x40 },
  { id: "camera", bit: 0x80 },
  { id: "vehicle", bit: 0x100 },
] as const;

export type CollisionType = (typeof COLLISION_TYPES)[number]["id"];

export const getCollisionTypes = (attributes: number): CollisionType[] =>
  COLLISION_TYPES.filter(({ bit }) => (attributes & bit) !== 0).map(({ id }) => id);

export interface UserTextEntry {
  key: string;
  value: string;
}

const MAX_USER_TEXT_BYTES = 65536;
const MAX_USER_TEXT_LINES = 256;

export const parseMeshUserText = (payload: Uint8Array): UserTextEntry[] => {
  const bounded = payload.subarray(0, MAX_USER_TEXT_BYTES);
  const end = bounded.indexOf(0);
  const text = new TextDecoder("windows-1252").decode(end < 0 ? bounded : bounded.subarray(0, end));

  return text
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, MAX_USER_TEXT_LINES)
    .map((line) => {
      const at = line.indexOf("=");

      return at < 0
        ? { key: "", value: line }
        : { key: line.slice(0, at).trim(), value: line.slice(at + 1).trim() };
    });
};
