import { FALLBACK_CASTLE_RADIUS } from '../../formats/map/mapCheck';
import { PAINTED_CLIFF_VERSION, TOO_OLD_TO_EDIT, type TerrainPatch } from '../../formats/map/mapTerrain';
import { buildImpassablePatch } from '../../game/mapdebug/buildImpassablePatch';
import { DEBUG_CHECKS, createDebugChecker, getRiverOutline, type DebugMapInput } from '../../game/mapdebug/createDebugChecker';
import type { DebugCheckId, DebugCheckResult, DebugFinding } from '../../game/mapdebug/debugFinding';
import type { FarmRule } from '../../game/mapdebug/findFarmRoom';
import type { HardSeams } from '../../game/mapdebug/findHardSeams';
import type { UnreachableGround } from '../../game/mapdebug/findUnreachableGround';
import { element } from '../shared/element';
import { showNotice } from '../shared/noticeBar';
import type { CheckMenuItem } from './checkMenu';
import { HALO, strokeLine, type GroundProjection, type TraceLine } from './editPaint';
import { getCheckFacts } from './mapCheckView';
import { READ_ONLY_NOTICE } from './messaging';
import { readAccent } from './selectionPaint';
import { state } from './state';
import { announce } from './statusRegion';
import { l10n } from '../../core/l10n';

export const MAP_DEBUG_SUMMARY = l10n.t('Map debug');

const LISTED_FINDINGS = 50;

const TERRAIN_SETTLE = 300;

export const DEBUG_COLOURS: Record<DebugCheckId, string> = {
  unreachable: '#D16BFF',
  seams: '#FFD23F',
  waterEdges: '#3DE0FF',
  stretchedCliffs: '#FF8C42',
  objects: '#FF4F81',
  roads: '#7CFF6B',
  starts: '#FF5F5F',
  farmSpots: '#F5C518',
};

const CELL_ALPHA = 170;

const CELL_CHECKS: readonly DebugCheckId[] = ['stretchedCliffs', 'seams', 'unreachable'];

const POINT_RADIUS = 7;
const FOCUS_RADIUS = 16;

export interface DebugViewHost {
  goTo(x: number, y: number): void;
  redraw(): void;
  applyPatch(patch: TerrainPatch, label: string): void;
  openSection(): void;
  softenHardEdges?(): void;
}

export interface DebugView {
  listMenuItems(): CheckMenuItem[];
  createSection(): HTMLDetailsElement;
  noteTerrainChanged(): void;
  update(): void;
  isShown(): boolean;
  getGroundLayer(base: { pixels: Uint8Array; version: number } | undefined): { pixels: Uint8Array; version: number } | undefined;
  paintCells2d(context: CanvasRenderingContext2D, scale: number): void;
  paint(context: CanvasRenderingContext2D, project: GroundProjection, trace: TraceLine): void;
  markUnreachable(): void;
}

const START_NAME = /^Player_\d+_Start$/i;

const DEFAULT_CLAIM_CELL = 20;
const DEFAULT_EDGE_DISTANCE = 30;
const DEFAULT_HEIGHT_VARIATION = 10;

const hexToRgb = (hex: string): [number, number, number] => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];

const readInput = (terrainVersion: number): DebugMapInput => {
  const heights = state.heights;
  const terrain = state.terrain;

  return {
    heights: heights && { ...heights, verticalScale: terrain?.verticalScale ?? 0, planes: terrain?.passability?.flags },
    terrainVersion,
    textures: terrain?.textures,
    water: terrain?.water ?? [],
    rivers: (terrain?.rivers ?? []).map((river) => getRiverOutline(river.lines)),
    objects: state.map.objects,
    starts: state.map.objects.flatMap((object) => {
      const name = object.properties.find((entry) => entry.key === 'waypointName')?.value.value;

      return typeof name === 'string' && START_NAME.test(name) ? [{ name, x: object.x, y: object.y }] : [];
    }),
    castleRadius: getCheckFacts().facts?.castle?.radius ?? FALLBACK_CASTLE_RADIUS,
    farmRule: readFarmRule(),
  };
};

const readFarmRule = (): FarmRule | undefined => {
  const facts = getCheckFacts().facts;
  const farmRadius = Math.max(0, ...(facts?.farms ?? []).map((farm) => farm.radius).filter((radius) => radius > 0 && radius <= 2000));

  return facts && farmRadius
    ? {
        castleRadius: facts.castle?.radius ?? FALLBACK_CASTLE_RADIUS,
        farmRadius,
        claimCellSize: facts.claimCellSize ?? DEFAULT_CLAIM_CELL,
        minEdgeDistance: facts.minEdgeDistance ?? DEFAULT_EDGE_DISTANCE,
        heightVariation: facts.heightVariation ?? DEFAULT_HEIGHT_VARIATION,
      }
    : undefined;
};

export const createDebugView = (host: DebugViewHost): DebugView => {
  const checker = createDebugChecker();
  const drawn = new Set<DebugCheckId>();
  let results = new Map<DebugCheckId, DebugCheckResult>();
  let terrainVersion = 0;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let section: HTMLDetailsElement | undefined;
  let focus: [number, number] | undefined;
  const openRows = new Set<DebugCheckId>();
  let layer: { key: readonly unknown[]; pixels: Uint8Array; version: number } | undefined;
  let merged: { key: readonly unknown[]; pixels: Uint8Array; version: number } | undefined;
  let image: { canvas: HTMLCanvasElement; version: number } | undefined;
  let layerVersion = 0;

  const isSectionOpen = () => !!section?.isConnected && section.open;

  const run = () => {
    const ids = new Set<DebugCheckId>(isSectionOpen() ? DEBUG_CHECKS.map(({ id }) => id) : drawn);

    results = new Map(checker.run(readInput(terrainVersion), ids).map((result) => [result.id, result]));
  };

  const getLayer = () => {
    const heights = state.heights;
    const shown = CELL_CHECKS.filter((id) => drawn.has(id) && results.get(id)?.cells);

    if (!heights || !shown.length) {
      return undefined;
    }
    const key = shown.map((id) => results.get(id));

    if (layer && key.length === layer.key.length && key.every((value, at) => value === layer!.key[at])) {
      return layer;
    }
    const columns = Math.max(1, heights.width - 1);
    const rows = Math.max(1, heights.height - 1);
    const pixels = new Uint8Array(columns * rows * 4);

    for (const id of shown) {
      const cells = results.get(id)!.cells!;
      const [r, g, b] = hexToRgb(DEBUG_COLOURS[id]);

      for (let cell = 0; cell < Math.min(cells.length, columns * rows); cell++) {
        if (cells[cell]) {
          pixels.set([r, g, b, CELL_ALPHA], cell * 4);
        }
      }
    }
    layer = { key, pixels, version: ++layerVersion };
    return layer;
  };

  const fillSection = () => {
    if (!section) {
      return;
    }
    const summary = section.querySelector('summary')!;

    section.replaceChildren(summary);
    if (!section.open) {
      return;
    }
    section.append(element('p', l10n.t('Tick a check to draw what it finds on the map; click a finding to go there.'), 'muted'));
    for (const { id, label, title } of DEBUG_CHECKS) {
      section.append(createCheckRow(id, label, title));
    }
  };

  const createFindingList = (findings: readonly DebugFinding[]) => {
    const list = element('ul', undefined, 'map-check-findings');

    for (const finding of findings.slice(0, LISTED_FINDINGS)) {
      const item = element('li', undefined, `finding ${finding.severity}`);
      const button = element('button', finding.message, 'finding-go');
      const [x, y] = finding.at;

      button.type = 'button';
      button.title = l10n.t('Go there ({0}, {1})', Math.round(x), Math.round(y));
      button.onclick = () => {
        focus = [x, y];
        host.goTo(x, y);
        host.redraw();
      };
      item.append(button);
      list.append(item);
    }
    if (findings.length > LISTED_FINDINGS) {
      list.append(element('li', l10n.t('… and {0} more, drawn on the map', findings.length - LISTED_FINDINGS), 'finding note'));
    }
    return list;
  };

  const createCheckRow = (id: DebugCheckId, label: string, title: string): HTMLDetailsElement => {
    const result = results.get(id);
    const row = element('details', undefined, 'debug-check');
    const summary = element('summary');
    const box = element('input');
    const swatch = element('span', undefined, 'debug-swatch');
    const count = result?.findings.length ?? 0;
    const warnings = result?.findings.filter((finding) => finding.severity === 'warning').length ?? 0;

    row.dataset.check = id;
    row.open = openRows.has(id);
    row.addEventListener('toggle', () => (row.open ? openRows.add(id) : openRows.delete(id)));
    box.type = 'checkbox';
    box.checked = drawn.has(id);
    box.setAttribute('aria-label', l10n.t('Draw {0} on the map', label));
    box.onclick = (event) => event.stopPropagation();
    box.onchange = () => setDrawn(id, box.checked);
    swatch.style.background = DEBUG_COLOURS[id];
    summary.title = `${title}${result?.elapsed !== undefined ? l10n.t(' · checked in {0} ms', Math.round(result.elapsed)) : ''}`;
    summary.append(box, swatch, element('span', label), element('span', count ? l10n.t(' · {0}{1}', count, warnings ? l10n.t(', {0} to look at', warnings) : '') : l10n.t(' · none'), 'muted'));
    row.append(summary);
    if (id === 'unreachable' && (result as UnreachableGround | undefined)?.cellCount) {
      const fix = element('button', l10n.t('Mark unreachable as impassable'), 'debug-fix');

      fix.type = 'button';
      fix.title = l10n.t('Sets the impassable plane on every unreachable cell, so the pathfinder plans around it; one undo step');
      fix.disabled = state.readOnly;
      fix.onclick = () => view.markUnreachable();
      row.append(fix);
    }
    if (id === 'seams' && host.softenHardEdges && ((result as HardSeams | undefined)?.edgeCount || (result as HardSeams | undefined)?.cornerCount)) {
      const fix = element('button', l10n.t('Soften all hard edges'), 'debug-fix');

      fix.type = 'button';
      fix.title = l10n.t('Lays the blends that soften every hard texture edge of the map, keeping each cell\'s texture; one undo step');
      fix.disabled = state.readOnly;
      fix.onclick = () => host.softenHardEdges?.();
      row.append(fix);
    }
    row.append(createFindingList(result?.findings ?? []));
    return row;
  };

  const refresh = () => {
    if (!drawn.size && !isSectionOpen()) {
      results = new Map();
      host.redraw();
      return;
    }
    run();
    fillSection();
    host.redraw();
  };

  const setDrawn = (id: DebugCheckId, isDrawn: boolean) => {
    if (isDrawn) {
      drawn.add(id);
    } else {
      drawn.delete(id);
    }
    refresh();
    const label = DEBUG_CHECKS.find((check) => check.id === id)!.label;
    const found = results.get(id)?.findings.length ?? 0;

    announce(isDrawn ? `${label}: ${found ? l10n.t('{0} found, drawn on the map', found) : l10n.t('none found')}` : l10n.t('{0} hidden', label));
  };

  const view: DebugView = {
    listMenuItems: () => [
      ...DEBUG_CHECKS.map(
        ({ id, label }): CheckMenuItem => ({
          label: `${label}${drawn.has(id) && results.get(id) ? ` (${results.get(id)!.findings.length})` : ''}`,
          isChecked: drawn.has(id),
          onSelect: () => setDrawn(id, !drawn.has(id)),
        }),
      ),
      {
        label: l10n.t('Show all'),
        isSeparated: true,
        onSelect: () => {
          DEBUG_CHECKS.forEach(({ id }) => drawn.add(id));
          refresh();
        },
      },
      {
        label: l10n.t('Hide all'),
        onSelect: () => {
          drawn.clear();
          focus = undefined;
          refresh();
        },
      },
      { label: l10n.t('List findings in Map info'), onSelect: () => host.openSection() },
    ],
    createSection() {
      section = element('details', undefined, 'map-debug');
      section.append(element('summary', MAP_DEBUG_SUMMARY));
      section.addEventListener('toggle', () => {
        if (section?.open) {
          run();
        }
        fillSection();
      });
      return section;
    },
    noteTerrainChanged() {
      terrainVersion++;
      if (!drawn.size && !isSectionOpen()) {
        return;
      }
      clearTimeout(settleTimer);
      settleTimer = setTimeout(refresh, TERRAIN_SETTLE);
    },
    update() {
      if (drawn.size || isSectionOpen()) {
        refresh();
      }
    },
    isShown: () => drawn.size > 0,
    getGroundLayer(base) {
      const own = getLayer();

      if (!own) {
        return base;
      }
      if (!base || base.pixels.length !== own.pixels.length) {
        return own;
      }
      const key = [own, base.pixels, base.version];

      if (!merged || !key.every((value, at) => value === merged!.key[at])) {
        const pixels = base.pixels.slice();

        for (let at = 0; at < pixels.length; at += 4) {
          if (own.pixels[at + 3]) {
            pixels.set(own.pixels.subarray(at, at + 4), at);
          }
        }
        merged = { key, pixels, version: ++layerVersion };
      }
      return merged;
    },
    paintCells2d(context, scale) {
      const heights = state.heights;
      const own = getLayer();

      if (!heights || !own) {
        return;
      }
      const columns = Math.max(1, heights.width - 1);
      const rows = Math.max(1, heights.height - 1);

      if (!image || image.version !== own.version || image.canvas.width !== columns || image.canvas.height !== rows) {
        const canvas = image?.canvas ?? document.createElement('canvas');
        const data = new ImageData(columns, rows);

        canvas.width = columns;
        canvas.height = rows;
        for (let y = 0; y < rows; y++) {
          data.data.set(own.pixels.subarray(y * columns * 4, (y + 1) * columns * 4), (rows - 1 - y) * columns * 4);
        }
        canvas.getContext('2d')?.putImageData(data, 0, 0);
        image = { canvas, version: own.version };
      }
      context.save();
      context.imageSmoothingEnabled = false;
      context.drawImage(image.canvas, 0, context.canvas.height - rows * scale, columns * scale, rows * scale);
      context.restore();
    },
    paint(context, project, trace) {
      context.save();
      context.lineCap = 'round';
      for (const id of drawn) {
        const result = results.get(id);
        const lines = result?.lines ?? [];

        for (let at = 0; at + 3 < lines.length; at += 4) {
          strokeLine(context, trace([[lines[at], lines[at + 1]], [lines[at + 2], lines[at + 3]]], false), DEBUG_COLOURS[id], 3);
        }
        for (const [x, y] of result?.points ?? []) {
          const point = project(x, y);

          if (point) {
            context.beginPath();
            context.arc(point[0], point[1], POINT_RADIUS, 0, Math.PI * 2);
            context.lineWidth = 4;
            context.strokeStyle = HALO;
            context.stroke();
            context.lineWidth = 2;
            context.strokeStyle = DEBUG_COLOURS[id];
            context.stroke();
          }
        }
      }
      const at = focus && project(focus[0], focus[1]);

      if (at) {
        context.beginPath();
        context.arc(at[0], at[1], FOCUS_RADIUS, 0, Math.PI * 2);
        context.lineWidth = 5;
        context.strokeStyle = HALO;
        context.stroke();
        context.lineWidth = 2.5;
        context.strokeStyle = readAccent();
        context.stroke();
      }
      context.restore();
    },
    markUnreachable() {
      const heights = state.heights;
      const passability = state.terrain?.passability;
      const result = results.get('unreachable') as UnreachableGround | undefined;
      const refusal = state.readOnly
        ? READ_ONLY_NOTICE
        : !heights || !passability
          ? l10n.t('This map has no passability planes to mark')
          : passability.version < PAINTED_CLIFF_VERSION
            ? TOO_OLD_TO_EDIT
            : !result?.cellCount
              ? l10n.t('No unreachable ground to mark')
              : undefined;

      if (refusal) {
        showNotice(refusal);
        announce(refusal);
        return;
      }
      const patch = buildImpassablePatch(result!.cells, heights!.width, heights!.height, passability!.flags);

      if (patch) {
        host.applyPatch(patch, l10n.t('Mark {0} unreachable cells impassable', result!.cellCount.toLocaleString('en-US')));
        announce(l10n.t('Marked {0} unreachable cells impassable', result!.cellCount.toLocaleString('en-US')));
      }
    },
  };

  return view;
};
