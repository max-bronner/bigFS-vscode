import type { MapEdit } from '../../formats/map/mapEdit';
import type { MapBlendRecord, MapCliffRecord } from '../../formats/map/mapBlendTiles';
import { PAINTED_BIT, TERRAIN_PLANES } from '../../formats/map/mapTerrain';
import type { TerrainPatch, TerrainRect } from '../../formats/map/mapTerrain';
import type { FromMapPage, HeightsView, TerrainAppliedMessage, TerrainPatchMessage, TerrainView } from './protocol';

export interface TerrainEditsHost {
  getHeights(): HeightsView | undefined;
  getTerrain(): TerrainView | undefined;
  post(message: FromMapPage): void;
  onChange(rect: TerrainRect): void;
  onRefused(message: string): void;
}

export interface TerrainEdits {
  apply(patch: TerrainPatch, label?: string, edits?: MapEdit[]): number;
  send(patch: TerrainPatch, label?: string, edits?: MapEdit[]): number;
  receive(message: TerrainPatchMessage): void;
  settle(message: TerrainAppliedMessage): void;
  setSequence(sequence: number | undefined): void;
  beginStroke(): void;
  endStroke(): void;
  readonly pending: number;
}

type Writable = { [index: number]: number; readonly length: number };

const writeRect = (target: ArrayLike<number> | undefined, width: number, rect: TerrainRect, values: ArrayLike<number> | undefined) => {
  if (!target || !values || values.length !== rect.width * rect.height) {
    return;
  }

  const cells = target as Writable;

  for (let row = 0; row < rect.height; row++) {
    for (let column = 0; column < rect.width; column++) {
      cells[(rect.y + row) * width + rect.x + column] = values[row * rect.width + column];
    }
  }
};

const isInside = ({ x, y, width, height }: TerrainRect, mapWidth: number, mapHeight: number) =>
  [x, y, width, height].every(Number.isInteger) && x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= mapWidth && y + height <= mapHeight;

const toList = (values: ArrayLike<number> | undefined) => (values ? Array.from(values) : undefined);

export const createTerrainEdits = (host: TerrainEditsHost): TerrainEdits => {
  let nextId = 1;
  const pending = new Set<number>();
  let sequence: number | undefined;
  let stroke: { sequence: number | undefined; received: TerrainPatchMessage[]; isSent: boolean } | undefined;

  const write = (
    rect: TerrainRect,
    values: Pick<TerrainPatch, 'heights' | 'tiles' | 'blends' | 'extraBlends' | 'cliffs' | 'flammability'> & { flags?: ArrayLike<number> },
  ) => {
    const heights = host.getHeights();

    if (!heights || !rect || !isInside(rect, heights.width, heights.height)) {
      return false;
    }

    const textures = host.getTerrain()?.textures;

    writeRect(heights.samples, heights.width, rect, values.heights);
    writeRect(textures?.tiles, heights.width, rect, values.tiles);
    writeRect(textures?.blends, heights.width, rect, values.blends);
    writeRect(textures?.extraBlends, heights.width, rect, values.extraBlends);
    writeRect(textures?.cliffs, heights.width, rect, values.cliffs);

    const passability = host.getTerrain()?.passability;

    writeRect(passability?.flags, heights.width, rect, values.flags);
    writeRect(passability?.flammability, heights.width, rect, values.flammability);
    host.onChange(rect);
    return true;
  };

  const post = (patch: TerrainPatch, label: string | undefined, edits?: MapEdit[]) => {
    const id = nextId++;

    pending.add(id);
    if (stroke) {
      stroke.isSent = true;
    }
    host.post({
      kind: 'terrainPatch',
      id,
      label,
      sequence: stroke ? stroke.sequence : sequence,
      ...(edits?.length && { edits }),
      patch: {
        rect: patch.rect,
        heights: toList(patch.heights),
        tiles: toList(patch.tiles),
        blends: toList(patch.blends),
        extraBlends: toList(patch.extraBlends),
        cliffs: toList(patch.cliffs),
        planes: toList(patch.planes),
        planeMask: patch.planeMask,
        flammability: toList(patch.flammability),
        ...(patch.cliffRange !== undefined && { cliffRange: patch.cliffRange }),
        ...(patch.blendRecords && { blendRecords: { from: patch.blendRecords.from, records: patch.blendRecords.records.map((record) => ({ ...record })) } }),
        ...(patch.cliffRecords && { cliffRecords: patch.cliffRecords.map((record) => ({ ...record, uvs: [...record.uvs] })) }),
      },
    });
    return id;
  };

  const mergePlanes = ({ rect, planes, planeMask = 0 }: TerrainPatch): number[] | undefined => {
    const flags = host.getTerrain()?.passability?.flags;
    const width = host.getHeights()?.width;

    if (!planes || !flags || width === undefined || planes.length !== rect.width * rect.height) {
      return undefined;
    }

    const painted = planeMask & (1 << TERRAIN_PLANES.impassable) ? PAINTED_BIT : 0;

    return Array.from(planes, (value, at) => {
      const current = flags[(rect.y + Math.floor(at / rect.width)) * width + rect.x + (at % rect.width)] ?? 0;

      return (current & ~planeMask) | (value & planeMask) | painted;
    });
  };

  const takeBlendRecords = (change: TerrainPatchMessage['blendRecords']) => {
    const records = host.getTerrain()?.textures?.blendRecords as MapBlendRecord[] | undefined;

    if (!records || !change || !Number.isInteger(change.from) || change.from < 0 || change.from > records.length || !Array.isArray(change.records)) {
      return;
    }
    records.length = change.from;
    records.push(...change.records);
  };

  const takeCliffRecords = (change: TerrainPatchMessage['cliffRecords']) => {
    const records = host.getTerrain()?.textures?.cliffRecords as MapCliffRecord[] | undefined;

    if (!records || !Array.isArray(change)) {
      return;
    }
    records.length = change.length;
    change.forEach((record, at) => (records[at] = record));
  };

  return {
    apply(patch, label, edits) {
      takeBlendRecords(patch.blendRecords);
      takeCliffRecords(patch.cliffRecords);
      write(patch.rect, { ...patch, flags: mergePlanes(patch) });
      return post(patch, label, edits);
    },
    send: post,
    receive(message) {
      if (typeof message.sequence === 'number') {
        sequence = message.sequence;
      }
      stroke?.received.push(message);
      takeBlendRecords(message.blendRecords);
      takeCliffRecords(message.cliffRecords);
      write(message.rect, message);
    },
    setSequence(next) {
      sequence = next;
    },
    beginStroke() {
      stroke = { sequence, received: [], isSent: false };
    },
    endStroke() {
      const done = stroke;

      stroke = undefined;
      if (done && !done.isSent) {
        for (const message of done.received) {
          takeBlendRecords(message.blendRecords);
          takeCliffRecords(message.cliffRecords);
          write(message.rect, message);
        }
      }
    },
    settle(message) {
      pending.delete(message.id);
      if (message.error) {
        host.onRefused(message.error);
      }
    },
    get pending() {
      return pending.size;
    },
  };
};
