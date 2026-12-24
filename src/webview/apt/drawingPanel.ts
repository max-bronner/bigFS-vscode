import { formatCount } from '../../core/messages';
import { l10n } from '../../core/l10n';
import type { Rgba, RuRun } from '../../formats/apt/aptGeometry';
import { getVsCodeApi } from '../shared/vscodeApi';
import { showNotice } from '../shared/noticeBar';
import { getImageRegion, showAtlas } from './atlas';
import { colourField, numberField } from './blocks/controls';
import { byId, createButton, createHeading, createRow, createToolRow } from './dom';
import { drawLines, drawPolygon, eraseAt, getDrawingRoom, makeSolid } from './drawOntoShape';
import type { DrawFill, DrawnRuns } from './drawOntoShape';
import { absoluteOf } from './placement';
import { HIT_MESH_CLOSED, createHitMeshPanel, getPickedButton } from './hitMeshPanel';
import type { Instance } from './instance';
import type { FromPage } from './protocol';
import { startSketch } from './sketchTool';
import type { Sketch } from './sketchTool';
import { currentPlayer, getInspectedInstance, getPixelSize, render } from './stage';
import { movie, state } from './state';

const vscode = getVsCodeApi<FromPage>();

const panel = byId('drawing');
const WHITE: Rgba = [255, 255, 255, 255];

let drawWith: 'run' | 'colour' | number = 'colour';

const getPickedShape = (): Instance | undefined => {
  const instance = getInspectedInstance() ?? currentPlayer().root;

  return instance.character?.type === 'shape' ? instance : undefined;
};

const runsOf = (shape: Instance): RuRun[] => shape.movie.shapes[shape.id] ?? [];

const commit = (shape: Instance, runs: RuRun[]) => vscode.postMessage({ kind: 'geometry', shape: shape.id, runs });

const preview = (shape: Instance, runs: RuRun[]) => {
  shape.movie.shapes[shape.id] = runs;
  render();
};

const replaceRun = (runs: RuRun[], at: number, run: RuRun): RuRun[] => runs.map((each, index) => (index === at ? run : each));

const moveRun = (runs: RuRun[], from: number, to: number): RuRun[] => {
  const next = [...runs];

  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

const describeRun = ({ style, triangles, lines }: RuRun): string => {
  const count = formatCount(triangles.length / 6, l10n.t('triangle'), l10n.t('triangles'));

  return style.kind === 'line'
    ? l10n.t('Lines · {0}', formatCount(lines.length / 4, l10n.t({ message: 'line', comment: 'a drawn line' }), l10n.t({ message: 'lines', comment: 'drawn lines' })))
    : style.kind === 'solid'
      ? l10n.t('Fill · {0}', count)
      : l10n.t('Texture #{0} · {1}', style.character, count);
};

const createRunRow = (shape: Instance, runs: RuRun[], index: number): HTMLElement => {
  const row = document.createElement('div');
  const swatch = document.createElement('span');
  const pick = createButton(describeRun(runs[index]), () => {
    state.run = index;
    showDrawing();
    showAtlas();
  });
  const [red, green, blue, alpha] = runs[index].style.color;
  const change = (label: string, title: string, isPossible: boolean, next: () => RuRun[], run: number) => {
    const button = createButton(label, () => {
      state.run = run;
      commit(shape, next());
    });

    button.title = title;
    button.setAttribute('aria-label', title);
    button.disabled = !isPossible;
    return button;
  };

  row.className = 'run-row';
  swatch.className = 'run-swatch';
  swatch.style.background = `rgba(${red},${green},${blue},${alpha / 255})`;
  pick.className = 'run-pick';
  pick.setAttribute('aria-pressed', String(index === state.run));
  row.append(
    swatch,
    pick,
    change('↑', l10n.t('Draw it before the one above'), index > 0, () => moveRun(runs, index, index - 1), index - 1),
    change('↓', l10n.t('Draw it after the one below'), index < runs.length - 1, () => moveRun(runs, index, index + 1), index + 1),
    change('✕', l10n.t('Remove'), true, () => runs.filter((_, at) => at !== index), Math.max(0, index - 1)),
  );
  return row;
};

const createRunControls = (shape: Instance, runs: RuRun[]): HTMLElement[] => {
  const at = state.run;
  const run = runs[at];
  const { style } = run;
  const withColour = (color: Rgba) => replaceRun(runs, at, { ...run, style: { ...style, color } });
  const controls = [
    createRow(
      l10n.t('Colour'),
      colourField(style.color, (color) => commit(shape, withColour(color)), {
        label: l10n.t('Colour'),
        onInput: (color) => preview(shape, withColour(color)),
      }),
    ),
  ];

  if (style.kind === 'line') {
    controls.push(
      createRow(
        l10n.t('Line width'),
        numberField(style.width, (width) => commit(shape, replaceRun(runs, at, { ...run, style: { ...style, width: Math.max(0, width) } })), undefined, 'short'),
      ),
    );
  } else if (style.kind === 'texture') {
    controls.push(createToolRow(createButton(l10n.t('Make it a colour fill'), () => commit(shape, replaceRun(runs, at, makeSolid(run))))));
  }
  return controls;
};

const sketch = (shape: Instance, kind: Sketch['kind'], drawOnto: (runs: RuRun[], points: [number, number][]) => DrawnRuns | undefined) =>
  startSketch({
    kind,
    owner: shape,
    matrix: absoluteOf(shape),
    room: kind === 'point' ? undefined : getDrawingRoom(runsOf(shape)),
    finish: (points) => {
      const drawn = drawOnto(movie().shapes[shape.id] ?? [], points);

      if (!drawn) {
        showNotice(kind === 'point' ? l10n.t('There is no triangle or line there.') : l10n.t('That covers nothing.'));
        return;
      }
      state.run = drawn.run;
      preview({ ...shape, movie: movie() }, drawn.runs);
      commit(shape, drawn.runs);
    },
  });

const createDrawTools = (shape: Instance, runs: RuRun[]): HTMLElement[] => {
  const picked = runs[state.run]?.style;
  const choose = document.createElement('select');
  const colour = picked?.color ?? WHITE;
  const images = shape.movie.characters.filter((each) => each.type === 'image');
  const canFill = picked && picked.kind !== 'line';

  choose.add(new Option(l10n.t('A new colour fill'), 'colour'));
  if (canFill) {
    choose.add(new Option(l10n.t('The picked fill'), 'run'));
  }
  for (const image of images) {
    choose.add(new Option(l10n.t('Texture #{0} · {1}', image.id, (shape.movie.imageTextures[image.id] ?? l10n.t('no texture')).split('/').pop()!), String(image.id)));
  }
  choose.value = String(drawWith);
  if (!choose.value) {
    choose.value = 'colour';
  }
  choose.onchange = () => (drawWith = choose.value === 'run' || choose.value === 'colour' ? choose.value : Number(choose.value));

  const getFill = (): DrawFill =>
    choose.value === 'run'
      ? { kind: 'run', run: state.run }
      : choose.value === 'colour'
        ? { kind: 'colour', colour: picked?.kind === 'solid' ? colour : WHITE }
        : { kind: 'image', image: Number(choose.value), box: getImageRegion(shape.movie, Number(choose.value)) };
  const fill = (kind: 'rectangle' | 'polygon') => () => sketch(shape, kind, (now, points) => drawPolygon(now, points, getFill()));

  return [
    createRow(l10n.t('Fill with'), choose),
    createToolRow(
      createButton(l10n.t('Rectangle'), fill('rectangle')),
      createButton(l10n.t('Polygon'), fill('polygon')),
      createButton(l10n.t('Line'), () =>
        sketch(shape, 'line', (now, points) =>
          drawLines(now, points, picked?.kind === 'line' && now[state.run]?.style.kind === 'line' ? { kind: 'run', run: state.run } : { kind: 'colour', colour: WHITE, width: 1 }),
        ),
      ),
      ...(runs.length
        ? [
            createButton(l10n.t('Erase'), () =>
              sketch(shape, 'point', (now, [point]) => {
                const left = eraseAt(now, point, 4 * getPixelSize());

                return left && { runs: left, run: Math.min(state.run, Math.max(0, left.length - 1)) };
              }),
            ),
          ]
        : []),
    ),
  ];
};

const createShapePanel = (shape: Instance): HTMLElement[] => {
  const heading = createHeading(l10n.t('Drawing'));
  const runs = runsOf(shape);

  if (shape.movie !== state.movie) {
    return [heading, createRow('', document.createTextNode(l10n.t('From {0}: edit it there', shape.movie.name)))];
  }
  state.run = Math.min(state.run, Math.max(0, runs.length - 1));

  const hint = document.createElement('p');

  hint.className = 'muted';
  hint.textContent = runs.length ? l10n.t('Drag the points of a shape with the wireframe on (W).') : l10n.t('This shape draws nothing yet.');

  return [
    heading,
    ...runs.map((_, index) => createRunRow(shape, runs, index)),
    ...(runs.length ? createRunControls(shape, runs) : []),
    ...createDrawTools(shape, runs),
    hint,
  ];
};

export const showDrawing = (): void => {
  const shape = getPickedShape();
  const button = shape ? undefined : getPickedButton();

  panel.replaceChildren(...(shape ? createShapePanel(shape) : button ? createHitMeshPanel(button, showDrawing) : []));
};

window.addEventListener(HIT_MESH_CLOSED, () => showDrawing());
