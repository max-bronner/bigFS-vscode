import { l10n } from '../../core/l10n';
import { getHitMeshBounds } from '../../formats/apt/aptHitMesh';
import type { HitMesh } from '../../formats/apt/aptHitMesh';
import type { ButtonRecord, Character, Rect } from '../../formats/apt/aptMovie';
import { showNotice } from '../shared/noticeBar';
import { createButton, createHeading, createToolRow } from './dom';
import { absoluteOf } from './placement';
import { createBoxMesh, createPolygonMesh, listOutlineEdges, moveMeshVertex, removeMeshVertex, splitMeshEdge, weldHitMesh } from './hitMeshEdits';
import type { MeshPoint } from './hitMeshEdits';
import type { Instance } from './instance';
import { previewCharacter } from './previewCharacter';
import { resolve } from './resolve';
import { apply, invert, multiply, transformRect, union } from './scene';
import type { Affine } from './scene';
import { send } from './send';
import { startSketch } from './sketchTool';
import { addTool, currentPlayer, getInspectedInstance, getPixelSize, play, render, view } from './stage';
import { state } from './state';

const HIT_TEST = 8;
const DRAWN_STATES = 7;
const VERTEX = 4;

type ButtonInstance = Instance & { character: Extract<Character, { type: 'button' }> };

let editing: number | undefined;
let picked: number | undefined;
let drag: { button: ButtonInstance; vertex: number; original: HitMesh; start: HitMesh; matrix: Affine } | undefined;

const isButton = (instance: Instance | undefined): instance is ButtonInstance => instance?.character?.type === 'button';

export const getPickedButton = (): ButtonInstance | undefined => {
  const inspected = getInspectedInstance();
  let at = inspected;

  while (at && !isButton(at)) {
    at = at.parent;
  }
  if (!at && !inspected) {
    at = currentPlayer().root;
  }
  return isButton(at) ? at : undefined;
};

const matrixOf = (record: ButtonRecord): Affine => [...record.matrix, ...record.translate];

const listMeshRecords = ({ movie, character }: ButtonInstance) =>
  character.records.filter((record) => record.flags & HIT_TEST && resolve(movie, record.character)?.character.type === 'shape');

const meshOf = ({ movie, id }: Instance): HitMesh => movie.hitMeshes?.[id] ?? { vertices: [], triangles: [] };

const preview = ({ movie, id }: Instance, mesh: HitMesh) => {
  (movie.hitMeshes ??= {})[id] = mesh;
  render();
};

const commit = (button: Instance, mesh: HitMesh | undefined) => {
  if (!mesh) {
    showNotice(l10n.t('That leaves no area to click on.'));
    return;
  }
  preview(button, mesh);
  send({ kind: 'buttonHitMesh', id: button.id, mesh });
};

const getArtBox = ({ movie, character }: ButtonInstance, through: Affine): Rect | undefined => {
  const boxes = character.records.flatMap((record) => {
    const art = record.flags & DRAWN_STATES ? previewCharacter(movie, record.character) : undefined;

    return art && !art.isEmpty ? [transformRect(matrixOf(record), art.bounds)] : [];
  });
  const box = union(boxes);

  return box && transformRect(invert(through), box);
};

const editedButton = (): ButtonInstance | undefined => {
  const button = view.interact || editing === undefined ? undefined : getPickedButton();

  return button?.id === editing && button?.movie === state.movie ? button : undefined;
};

const draw = (button: ButtonInstance, kind: 'rectangle' | 'polygon') => {
  const [record] = listMeshRecords(button);
  const through = matrixOf(record);
  const box = getHitMeshBounds(meshOf(button)) ?? getArtBox(button, through);

  startSketch({
    kind,
    owner: button,
    matrix: multiply(absoluteOf(button), through),
    room: box,
    finish: (points) => {
      const now = getPickedButton();

      if (now) {
        commit(now, createPolygonMesh(points));
      }
    },
  });
};

export const editHitMesh = (id: number): void => {
  editing = id;
  picked = undefined;
  if (view.playing) {
    play(false);
  }
  render();
};

const createText = (text: string): HTMLElement => {
  const element = document.createElement('p');

  element.className = 'muted';
  element.textContent = text;
  return element;
};

const explainNoRecord = ({ id, movie, character }: ButtonInstance): HTMLElement[] => {
  const shape = character.records.find((record) => resolve(movie, record.character)?.character.type === 'shape');
  const hasHitRecord = character.records.some((record) => record.flags & HIT_TEST);

  return [
    createText(hasHitRecord
    ? l10n.t('No hit test record of this button places a shape, so its hit mesh is never used: a text field there takes clicks by its box, a sprite or an image none.')
      : l10n.t('This button takes no clicks: none of its records has the hit test state.')),
    shape
      ? createToolRow(createButton(l10n.t('Make it clickable'), () => send({ kind: 'buttonRecord', offset: shape.offset, flags: shape.flags | HIT_TEST })))
      : createText(l10n.t('Add a record placing a shape, with the hit test state (#{0}, State records).', id)),
  ];
};

export const createHitMeshPanel = (button: ButtonInstance, refresh: () => void): HTMLElement[] => {
  const heading = createHeading(l10n.t('Clickable area'));

  if (button.movie !== state.movie) {
    return [heading, createText(l10n.t('From {0}: edit it there', button.movie.name))];
  }

  const [record] = listMeshRecords(button);

  if (!record) {
    return [heading, ...explainNoRecord(button)];
  }

  const mesh = weldHitMesh(meshOf(button));
  const box = getHitMeshBounds(mesh);
  const summary = document.createElement('span');
  const edit = createButton(l10n.t('Edit on the stage'), () => {
    if (editing === button.id) {
      editing = undefined;
      render();
    } else {
      if (view.interact) {
        document.getElementById('mode-inspect')?.click();
      }
      editHitMesh(button.id);
    }
    refresh();
  });
  const isEditing = editing === button.id;
  const parts: HTMLElement[] = [
    heading,
    createToolRow(summary),
    createToolRow(
      edit,
      createButton(l10n.t('Fit to art'), () => {
        const art = getArtBox(button, matrixOf(record));

        if (art) {
          commit(button, createBoxMesh(art));
        } else {
          showNotice(l10n.t('This button draws nothing to fit to.'));
        }
      }),
      createButton(l10n.t('Rectangle'), () => draw(button, 'rectangle')),
      createButton(l10n.t('Polygon'), () => draw(button, 'polygon')),
    ),
  ];

  summary.textContent = box
    ? l10n.t('{0} triangles, {1}×{2}', mesh.triangles.length / 3, Math.round(box[2] - box[0]), Math.round(box[3] - box[1]))
    : l10n.t('Empty: the button takes no clicks');
  edit.setAttribute('aria-pressed', String(isEditing));
  if (isEditing) {
    parts.push(createText(l10n.t('Drag a corner, or a hollow point to add one. Delete or Alt+click removes a corner, the arrows move it, Esc ends.')));
  }
  return parts;
};

const middleOf = ({ vertices }: HitMesh, [from, to]: readonly [number, number]): MeshPoint => [
  (vertices[from * 2] + vertices[to * 2]) / 2,
  (vertices[from * 2 + 1] + vertices[to * 2 + 1]) / 2,
];

const spaceOf = (button: ButtonInstance): Affine | undefined => {
  const [record] = listMeshRecords(button);

  return record && multiply(absoluteOf(button), matrixOf(record));
};

const grabAt = (button: ButtonInstance, matrix: Affine, point: MeshPoint): { mesh: HitMesh; vertex: number } | undefined => {
  const mesh = weldHitMesh(meshOf(button));
  const isNear = (at: MeshPoint) => {
    const [x, y] = apply(matrix, at);

    return Math.hypot(x - point[0], y - point[1]) <= (VERTEX + 2) * getPixelSize();
  };

  for (let vertex = 0; vertex < mesh.vertices.length / 2; vertex++) {
    if (isNear([mesh.vertices[vertex * 2], mesh.vertices[vertex * 2 + 1]])) {
      return { mesh, vertex };
    }
  }

  const edge = listOutlineEdges(mesh).find((each) => isNear(middleOf(mesh, each)));

  return edge && { mesh: splitMeshEdge(mesh, edge, middleOf(mesh, edge)), vertex: mesh.vertices.length / 2 };
};

const removePicked = (button: ButtonInstance, vertex: number) => {
  picked = undefined;
  commit(button, removeMeshVertex(weldHitMesh(meshOf(button)), vertex));
};

addTool({
  down: (point, event) => {
    const button = editedButton();
    const matrix = button && spaceOf(button);
    const grab = matrix && grabAt(button!, matrix, point);

    if (!grab) {
      return false;
    }

    const { mesh, vertex } = grab;

    if (event.altKey) {
      if (vertex < weldHitMesh(meshOf(button!)).vertices.length / 2) {
        removePicked(button!, vertex);
      }
      return true;
    }
    picked = vertex;
    drag = { button: button!, vertex, original: meshOf(button!), start: mesh, matrix };
    preview(button!, mesh);
    return true;
  },
  move: (point) => {
    if (drag) {
      const [x, y] = apply(invert(drag.matrix), point).map((value) => Math.round(value * 20) / 20);

      preview(drag.button, moveMeshVertex(drag.start, drag.vertex, [x, y]));
    }
    return true;
  },
  up: () => {
    if (!drag) {
      return;
    }

    const { button, original, start, vertex } = drag;
    const mesh = meshOf(button);

    drag = undefined;
    if (mesh === start) {
      preview(button, original);
      return;
    }

    const welded = weldHitMesh(mesh);

    picked = welded.vertices.length === mesh.vertices.length ? findVertex(welded, [mesh.vertices[vertex * 2], mesh.vertices[vertex * 2 + 1]]) : undefined;
    if (welded.triangles.length) {
      commit(button, welded);
    } else {
      preview(button, original);
      commit(button, undefined);
    }
  },
  draw: (ctx, pixel) => {
    const button = editedButton();

    if (!button) {
      return;
    }

    const mesh = drag ? meshOf(button) : weldHitMesh(meshOf(button));
    const at = (matrix: Affine, index: number) => apply(matrix, [mesh.vertices[index * 2], mesh.vertices[index * 2 + 1]]);

    ctx.lineWidth = pixel;
    ctx.strokeStyle = 'rgba(255,150,0,1)';
    ctx.fillStyle = 'rgba(255,150,0,0.3)';
    for (const record of listMeshRecords(button)) {
      const matrix = multiply(absoluteOf(button), matrixOf(record));

      ctx.beginPath();
      for (let index = 0; index < mesh.triangles.length; index += 3) {
        ctx.moveTo(...at(matrix, mesh.triangles[index]));
        ctx.lineTo(...at(matrix, mesh.triangles[index + 1]));
        ctx.lineTo(...at(matrix, mesh.triangles[index + 2]));
        ctx.closePath();
      }
      ctx.fill();
      ctx.stroke();
    }

    const matrix = spaceOf(button);

    if (!matrix) {
      return;
    }
    ctx.fillStyle = 'white';
    if (!drag) {
      for (const edge of listOutlineEdges(mesh)) {
        ctx.beginPath();
        ctx.arc(...apply(matrix, middleOf(mesh, edge)), (VERTEX - 1) * pixel, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    for (let index = 0; index < mesh.vertices.length / 2; index++) {
      const [x, y] = at(matrix, index);

      ctx.fillStyle = index === picked ? 'rgba(255,150,0,1)' : 'white';
      ctx.fillRect(x - VERTEX * pixel, y - VERTEX * pixel, 2 * VERTEX * pixel, 2 * VERTEX * pixel);
      ctx.strokeRect(x - VERTEX * pixel, y - VERTEX * pixel, 2 * VERTEX * pixel, 2 * VERTEX * pixel);
    }
  },
  cursor: (point) => {
    const button = editedButton();
    const matrix = button && spaceOf(button);

    return matrix && grabAt(button!, matrix, point) ? 'crosshair' : undefined;
  },
});

const findVertex = ({ vertices }: HitMesh, [x, y]: MeshPoint): number | undefined => {
  for (let index = 0; index < vertices.length / 2; index++) {
    if (vertices[index * 2] === x && vertices[index * 2 + 1] === y) {
      return index;
    }
  }
  return undefined;
};

const ARROWS: Record<string, MeshPoint> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const press = (button: ButtonInstance, event: KeyboardEvent): boolean => {
  if (event.key === 'Escape') {
    editing = picked = undefined;
    window.dispatchEvent(new Event(HIT_MESH_CLOSED));
    render();
    return true;
  }

  const mesh = weldHitMesh(meshOf(button));

  if (picked === undefined || picked >= mesh.vertices.length / 2) {
    return false;
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    removePicked(button, picked);
    return true;
  }

  const by = ARROWS[event.key];

  if (by) {
    const step = event.shiftKey ? 10 : 1;
    const to: MeshPoint = [mesh.vertices[picked * 2] + by[0] * step, mesh.vertices[picked * 2 + 1] + by[1] * step];
    const moved = weldHitMesh(moveMeshVertex(mesh, picked, to));

    picked = findVertex(moved, to);
    commit(button, moved.triangles.length ? moved : undefined);
  }
  return !!by;
};

export const HIT_MESH_CLOSED = 'apt-hit-mesh-closed';

window.addEventListener(
  'keydown',
  (event) => {
    const target = event.target as HTMLElement;
    const button = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.closest('#details, #layers, .bk-popup, .menu, .picker') ? undefined : editedButton();

    if (button && !event.ctrlKey && !event.metaKey && !event.altKey && press(button, event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  },
  true,
);
