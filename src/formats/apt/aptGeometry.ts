import { l10n } from '../../core/l10n';

export type Rgba = [number, number, number, number];

export type RuStyle =
  | { kind: 'solid'; color: Rgba }
  | { kind: 'line'; width: number; color: Rgba }
  | {
      kind: 'texture';
      color: Rgba;
      character: number;
      transform: [number, number, number, number, number, number];
    };

export interface RuRun {
  style: RuStyle;
  triangles: number[];
  lines: number[];
}

export const parseRu = (text: string): RuRun[] => {
  const runs: RuRun[] = [];
  let current: RuRun | undefined;

  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();

    if (!line || line === 'c') {
      return;
    }

    const [kind, body = ''] = line.split(/\s+/, 2);
    const fields = body.split(':');
    const numbers = fields.map(Number);
    const fail = (reason: string) => {
      throw new Error(`.ru line ${index + 1}: ${reason}`);
    };

    if (kind === 's') {
      const [styleKind, ...values] = fields;
      const n = values.map(Number);
      let style: RuStyle;

      if (styleKind === 's' && n.length === 4) {
        style = { kind: 'solid', color: [n[0], n[1], n[2], n[3]] };
      } else if (styleKind === 'l' && n.length === 5) {
        style = { kind: 'line', width: n[0], color: [n[1], n[2], n[3], n[4]] };
      } else if (styleKind === 'tc' && n.length === 11) {
        style = {
          kind: 'texture',
          color: [n[0], n[1], n[2], n[3]],
          character: n[4],
          transform: [n[5], n[6], n[7], n[8], n[9], n[10]],
        };
      } else {
        return fail(l10n.t('unknown style \'{0}\'', body));
      }

      if (n.some((value) => !Number.isFinite(value))) {
        return fail(l10n.t('a style value is not a number'));
      }

      current = { style, triangles: [], lines: [] };
      runs.push(current);
      return;
    }

    if (!current) {
      return fail(l10n.t('a primitive before any style'));
    }

    if (
      kind === 't' &&
      numbers.length === 6 &&
      numbers.every(Number.isFinite)
    ) {
      current.triangles.push(...numbers);
    } else if (
      kind === 'l' &&
      numbers.length === 4 &&
      numbers.every(Number.isFinite)
    ) {
      current.lines.push(...numbers);
    } else {
      fail(l10n.t('cannot read \'{0}\'', line));
    }
  });

  return runs;
};

export type DatLocation =
  | { kind: 'atlas'; page: number }
  | {
      kind: 'standalone';
      rect: [number, number, number, number];
      textureSize?: [number, number];
    };

export const parseDat = (text: string): Map<number, DatLocation> => {
  const entries = new Map<number, DatLocation>();

  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();

    if (!line || line.startsWith(';')) {
      return;
    }

    const atlas = /^(\d+)\s*->\s*(\d+)$/.exec(line);
    const standalone = /^(\d+)\s*=\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/.exec(line);

    const sized = /^(\d+)\s*=\s*(\d+)\s+(\d+)\s*\(\s*(\d+)\s+(\d+)\s*\)$/.exec(line);

    if (atlas) {
      entries.set(Number(atlas[1]), { kind: 'atlas', page: Number(atlas[2]) });
    } else if (standalone) {
      const [, id, ...rect] = standalone.map(Number);

      entries.set(id, {
        kind: 'standalone',
        rect: rect as [number, number, number, number],
      });
    } else if (sized) {
      const [, id, width, height, fileWidth, fileHeight] = sized.map(Number);

      entries.set(id, {
        kind: 'standalone',
        rect: [0, 0, width, height],
        textureSize: [fileWidth, fileHeight],
      });
    } else {
      throw new Error(`.dat line ${index + 1}: cannot read '${line}'`);
    }
  });

  return entries;
};

export const getTexturePath = (
  movie: string,
  id: number,
  location: DatLocation,
): string =>
  `art/textures/apt_${movie.toLowerCase()}_${location.kind === 'atlas' ? location.page : id}.tga`;

const formatNumber = (value: number): string =>
  Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));

export const formatRuStyle = (style: RuStyle): string => {
  const join = (values: number[]) => values.map(formatNumber).join(':');

  return style.kind === 'solid'
    ? `s s:${join(style.color)}`
    : style.kind === 'line'
      ? `s l:${join([style.width, ...style.color])}`
      : `s tc:${join([...style.color, style.character, ...style.transform])}`;
};

export const writeRu = (runs: RuRun[]): string => {
  const lines: string[] = [];
  const join = (values: number[]) => values.map(formatNumber).join(':');

  for (const run of runs) {
    lines.push('c');
    lines.push(formatRuStyle(run.style));
    for (let i = 0; i < run.triangles.length; i += 6) {
      lines.push(`t ${join(run.triangles.slice(i, i + 6))}`);
    }
    for (let i = 0; i < run.lines.length; i += 4) {
      lines.push(`l ${join(run.lines.slice(i, i + 4))}`);
    }
  }
  return lines.join('\n') + '\n';
};

const SIZED_DAT_HEADER = [
  '; File created automatically by AptToBigc.pl',
  '; Used to remember original sizes of textures since it is needed',
  '; in calculations to set the UV coords.',
];

export const isSizedDat = (
  entries: Map<number, DatLocation>,
  text = '',
): boolean =>
  [...entries.values()].some(
    (location) => location.kind === 'standalone' && !!location.textureSize,
  ) || text.trimStart().startsWith(SIZED_DAT_HEADER[0]);

const formatStandalone = (
  id: number,
  { rect, textureSize }: Extract<DatLocation, { kind: 'standalone' }>,
): string =>
  textureSize && rect[0] === 0 && rect[1] === 0
    ? `${id}=${rect[2]} ${rect[3]} (${textureSize.join(' ')})`
    : `${id}=${rect.join(' ')}`;

export const writeDat = (entries: Map<number, DatLocation>): string => {
  const sorted = [...entries].sort((a, b) => a[0] - b[0]);
  const header = isSizedDat(entries)
    ? SIZED_DAT_HEADER
    : ['; Created by AptToBigc.'];

  return (
    [
      ...header,
      ...sorted.flatMap(([id, location]) =>
        location.kind === 'standalone' ? [formatStandalone(id, location)] : [],
      ),
      ...(header.length === 1 ? header : []),
      ...sorted.flatMap(([id, location]) =>
        location.kind === 'atlas' ? [`${id}->${location.page}`] : [],
      ),
    ].join('\r\n') + '\r\n'
  );
};

export const getRunBounds = (
  runs: RuRun[],
): [number, number, number, number] | undefined => {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  let hasPoint = false;

  for (const run of runs) {
    for (const points of [run.triangles, run.lines]) {
      for (let i = 0; i < points.length; i += 2) {
        hasPoint = true;
        left = Math.min(left, points[i]);
        right = Math.max(right, points[i]);
        top = Math.min(top, points[i + 1]);
        bottom = Math.max(bottom, points[i + 1]);
      }
    }
  }
  return hasPoint ? [left, top, right, bottom] : undefined;
};

export const fitTexture = (
  [left, top, right, bottom]: [number, number, number, number],
  [u0, v0, u1, v1]: [number, number, number, number],
): [number, number, number, number, number, number] => {
  const scaleU = (u1 - u0) / (right - left || 1);
  const scaleV = (v1 - v0) / (bottom - top || 1);

  return [scaleU, 0, 0, scaleV, u0 - left * scaleU, v0 - top * scaleV];
};

export const areRunsWellFormed = (runs: unknown): runs is RuRun[] =>
  Array.isArray(runs) &&
  runs.every((run: RuRun) => {
    const style = run?.style;
    const numbers = (values: unknown, size: number) =>
      Array.isArray(values) &&
      values.length % size === 0 &&
      values.every((value) => Number.isFinite(value));

    return (
      numbers(run?.triangles, 6) &&
      numbers(run?.lines, 4) &&
      numbers(style?.color, 4) &&
      style.color.length === 4 &&
      (style.kind === 'solid' ||
        (style.kind === 'line' && Number.isFinite(style.width)) ||
        (style.kind === 'texture' &&
          Number.isInteger(style.character) &&
          numbers(style.transform, 6) &&
          style.transform.length === 6))
    );
  });

export const fitRunTo = (
  run: RuRun,
  image: number,
  box: [number, number, number, number],
): RuRun => ({
  ...run,
  style: {
    kind: 'texture',
    color:
      run.style.kind === 'texture' ? run.style.color : [255, 255, 255, 255],
    character: image,
    transform: fitTexture(getRunBounds([run]) ?? [0, 0, 1, 1], box),
  },
});

export const findRuStyleLines = (text: string): number[] =>
  text
    .split(/\r?\n/)
    .flatMap((line, index) => (/^\s*s\s/.test(line) ? [index] : []));

export type TextureBox = [number, number, number, number];

export const getRunTextureBox = (run: RuRun): TextureBox | undefined => {
  const bounds = getRunBounds([run]);

  if (run.style.kind !== 'texture' || !bounds) {
    return undefined;
  }

  const [a, b, c, d, e, f] = run.style.transform;
  const [left, top, right, bottom] = bounds;
  const corners = [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
  const us = corners.map(([u]) => u);
  const vs = corners.map(([, v]) => v);

  return [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)];
};

export const setRunTextureBox = (run: RuRun, box: TextureBox): RuRun => {
  const current = getRunTextureBox(run);

  if (run.style.kind !== 'texture' || !current) {
    return run;
  }

  const scaleU = (box[2] - box[0]) / (current[2] - current[0] || 1);
  const scaleV = (box[3] - box[1]) / (current[3] - current[1] || 1);
  const [a, b, c, d, e, f] = run.style.transform;

  return {
    ...run,
    style: {
      ...run.style,
      transform: [
        scaleU * a,
        scaleV * b,
        scaleU * c,
        scaleV * d,
        scaleU * (e - current[0]) + box[0],
        scaleV * (f - current[1]) + box[1],
      ],
    },
  };
};
