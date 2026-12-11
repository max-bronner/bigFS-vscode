import { DEFAULT_BRUSH_BANDS, MAX_BRUSH_BANDS, SCATTER_BOUNDS } from '../../game/mapbrush/mapBrush';
import type { BandMode, BrushBands } from '../../game/mapbrush/mapBrush';
import { element } from '../shared/element';
import { l10n } from '../../core/l10n';

export interface BandRadii {
  objects: number;
  texture: number | undefined;
}

export interface BrushBandsForm {
  readonly element: HTMLElement;
  read(): unknown;
  createBandSelect(band: number | undefined): HTMLSelectElement;
  refresh(): void;
}

const LEAST_WIDTH = SCATTER_BOUNDS.bandEdge.min;

const roundShare = (share: number) => Math.round(share * 100) / 100;

const formatWidth = (value: number) => String(Math.round(value * 10) / 10);

export const createBrushBandsForm = (bands: BrushBands | undefined, getRadii: () => BandRadii): BrushBandsForm => {
  const root = element('fieldset', undefined, 'brush-fieldset brush-bands');
  const toggle = element('input');
  const toggleLabel = element('label');
  const body = element('div', undefined, 'brush-bands-body');
  const mode = element('select');
  const ragged = element('input');
  const bar = element('div', undefined, 'band-bar');
  const list = element('div', undefined, 'band-list');
  const add = element('button', l10n.t('Add band'));
  const optionGrid = element('div', undefined, 'brush-options');
  const selects = new Set<HTMLSelectElement>();
  let edges = [...(bands ?? DEFAULT_BRUSH_BANDS).edges];
  let density = [...(bands ?? DEFAULT_BRUSH_BANDS).density];
  let isBuilt = false;

  toggle.type = 'checkbox';
  toggle.checked = !!bands;
  toggleLabel.append(toggle, ` ${l10n.t('Lay textures and objects in bands by distance')}`);
  toggleLabel.title = l10n.t('Each texture and object picks a band, a ring by distance from the middle: a road with verges, reeds along a river bed');

  const modes: { value: BandMode; label: string; title: string }[] = [
    { value: 'path', label: l10n.t('Path'), title: l10n.t('From the line the stroke draws: the middle band runs along it, the outer bands along both sides') },
    { value: 'radial', label: l10n.t('Radial'), title: l10n.t('From the middle of each dab, every dab painting over the last') },
  ];

  mode.append(...modes.map((choice) => Object.assign(element('option', choice.label), { value: choice.value, title: choice.title })));
  mode.value = bands?.mode ?? DEFAULT_BRUSH_BANDS.mode;
  mode.setAttribute('aria-label', l10n.t('Measure bands from'));
  mode.title = l10n.t('Path: from the line the stroke draws. Radial: from the middle of each dab');
  ragged.type = 'number';
  ragged.min = String(SCATTER_BOUNDS.percent.min);
  ragged.max = String(SCATTER_BOUNDS.percent.max);
  ragged.step = '5';
  ragged.value = String(bands?.ragged ?? DEFAULT_BRUSH_BANDS.ragged);
  ragged.setAttribute('aria-label', l10n.t('Ragged edges %'));
  ragged.title = l10n.t('How far band borders wander along noise: 100 moves them up to a fifth of the radius either way');

  const modeLabel = element('label');
  const raggedLabel = element('label');

  modeLabel.append(`${l10n.t('Measure from')} `, mode);
  raggedLabel.append(`${l10n.t('Ragged edges %')} `, ragged);
  optionGrid.append(modeLabel, raggedLabel);
  bar.setAttribute('aria-hidden', 'true');
  bar.title = l10n.t('The bands from the middle (left) to the rim (right): drag a border to move it');
  add.type = 'button';
  add.title = l10n.t('Add a band outside the others, taking the outer half of the last');

  const fillSelect = (select: HTMLSelectElement, band: string) => {
    select.replaceChildren(
      Object.assign(element('option', l10n.t('All')), { value: '' }),
      ...edges.map((_, at) => Object.assign(element('option', String(at + 1)), { value: String(at) })),
    );
    select.value = band !== '' && Number(band) < edges.length ? band : '';
    select.disabled = !toggle.checked;
  };

  const showSelects = () => {
    for (const select of [...selects]) {
      if (select.isConnected) {
        fillSelect(select, select.value);
      } else {
        selects.delete(select);
      }
    }
  };

  const renumberSelects = (removed: number) => {
    for (const select of selects) {
      const value = select.value === '' ? undefined : Number(select.value);

      if (value !== undefined && value >= removed) {
        select.value = value === removed ? '' : String(value - 1);
      }
    }
  };

  const describeWidth = (band: number): string => {
    const share = edges[band] - (edges[band - 1] ?? 0);
    const radii = getRadii();
    const units = l10n.t('{0} units', formatWidth(share * radii.objects));

    return radii.texture === undefined ? units : l10n.t('{0} cells · {1}', formatWidth(share * radii.texture), units);
  };

  const placeBorders = () => {
    bar.querySelectorAll<HTMLElement>('.band-segment').forEach((segment, band) => (segment.style.width = `${(edges[band] - (edges[band - 1] ?? 0)) * 100}%`));
    bar.querySelectorAll<HTMLElement>('.band-handle').forEach((handle, border) => (handle.style.left = `${edges[border] * 100}%`));
    list.querySelectorAll<HTMLElement>('.band-row').forEach((row, band) => {
      const outer = row.querySelector<HTMLInputElement>('input.band-edge')!;

      outer.min = String(Math.round(((edges[band - 1] ?? 0) + LEAST_WIDTH) * 100));
      outer.max = String(band === edges.length - 1 ? 100 : Math.round((edges[band + 1] - LEAST_WIDTH) * 100));
      outer.value = String(Math.round(edges[band] * 100));
    });
    showWidths();
  };

  const showWidths = () => {
    if (isBuilt) {
      list.querySelectorAll('.band-width').forEach((width, band) => (width.textContent = describeWidth(band)));
    }
  };

  const show = () => {
    bar.replaceChildren(
      ...edges.map((_, band) => element('span', String(band + 1), `band-segment band-${band}`)),
      ...edges.slice(0, -1).map((_, border) => {
        const handle = element('span', undefined, 'band-handle');

        handle.onpointerdown = (event) => startDrag(event, border);
        return handle;
      }),
    );
    list.replaceChildren(
      ...edges.map((_, band) => {
        const row = element('div', undefined, 'band-row');
        const outer = element('input', undefined, 'band-edge');
        const objects = element('input');
        const remove = element('button', '×');
        const isLast = band === edges.length - 1;

        outer.type = 'number';
        outer.disabled = isLast;
        outer.setAttribute('aria-label', isLast ? l10n.t('Band {0} reaches the rim', band + 1) : l10n.t('Band {0} outer edge, percent of the radius', band + 1));
        outer.title = outer.getAttribute('aria-label')!;
        outer.onchange = () => {
          const value = Number(outer.value);

          if (Number.isFinite(value)) {
            moveBorder(band, value / 100);
          }
        };
        objects.type = 'number';
        objects.min = String(SCATTER_BOUNDS.bandDensity.min);
        objects.max = String(SCATTER_BOUNDS.bandDensity.max);
        objects.step = '10';
        objects.value = String(density[band] ?? 100);
        objects.setAttribute('aria-label', l10n.t('Band {0} object density, percent of the brush\'s', band + 1));
        objects.title = objects.getAttribute('aria-label')!;
        objects.onchange = () => (density[band] = Number(objects.value));
        remove.type = 'button';
        remove.title = l10n.t('Remove band {0}; its textures and objects go to every band', band + 1);
        remove.disabled = edges.length <= 1;
        remove.onclick = () => removeBand(band);

        const outerLabel = element('label');
        const objectsLabel = element('label');

        outerLabel.append(`${l10n.t('To')} `, outer, element('span', '%'));
        objectsLabel.append(`${l10n.t('Objects')} `, objects, element('span', '%'));
        row.append(element('span', l10n.t('Band {0}', band + 1), `band-name band-${band}`), outerLabel, element('span', '', 'muted band-width'), objectsLabel, remove);
        return row;
      }),
    );
    add.disabled = edges.length >= MAX_BRUSH_BANDS;
    placeBorders();
    showSelects();
  };

  const moveBorder = (band: number, share: number) => {
    const low = (edges[band - 1] ?? 0) + LEAST_WIDTH;
    const high = (edges[band + 1] ?? (1 + LEAST_WIDTH)) - LEAST_WIDTH;

    edges = edges.map((edge, at) => (at === band ? roundShare(Math.min(Math.max(share, low), high)) : edge));
    placeBorders();
  };

  const startDrag = (event: PointerEvent, border: number) => {
    const handle = event.currentTarget as HTMLElement;

    event.preventDefault();
    handle.setPointerCapture?.(event.pointerId);
    handle.onpointermove = (move) => {
      const box = bar.getBoundingClientRect();

      if (box.width > 0) {
        moveBorder(border, (move.clientX - box.left) / box.width);
      }
    };
    handle.onpointerup = () => {
      handle.onpointermove = null;
      handle.onpointerup = null;
    };
  };

  const removeBand = (band: number) => {
    if (edges.length <= 1) {
      return;
    }
    const edge = band === edges.length - 1 ? band - 1 : band;

    edges = edges.filter((_, at) => at !== edge);
    edges[edges.length - 1] = 1;
    density = density.filter((_, at) => at !== band);
    renumberSelects(band);
    show();
  };

  add.onclick = () => {
    if (edges.length >= MAX_BRUSH_BANDS) {
      return;
    }

    const inner = edges[edges.length - 2] ?? 0;

    edges = [...edges.slice(0, -1), roundShare((inner + 1) / 2), 1];
    density = [...density, 100];
    show();
  };

  const showBody = () => {
    body.hidden = !toggle.checked;
    showSelects();
  };

  toggle.onchange = showBody;
  body.append(optionGrid, bar, list, add);
  root.append(element('legend', l10n.t('Bands')), toggleLabel, body);
  show();
  showBody();

  return {
    element: root,
    read: () =>
      toggle.checked
        ? {
            mode: mode.value,
            edges: [...edges],
            ragged: ragged.value.trim() === '' ? undefined : Number(ragged.value),
            density: [...density],
          }
        : undefined,
    createBandSelect(band) {
      const select = element('select');

      select.setAttribute('aria-label', l10n.t('Band'));
      select.title = l10n.t('The band this lays in; All lays it in every band');
      fillSelect(select, band === undefined ? '' : String(band));
      selects.add(select);
      return select;
    },
    refresh() {
      isBuilt = true;
      showWidths();
    },
  };
};
