import {
  dragGround,
  hitPlane,
  jumpTo,
  resetOrientation,
  rotateCamera,
  setPanInput,
  setPitch,
  zoomCamera,
  type Ray,
  type RtsCameraState,
} from '../../game/terrain/rtsCamera';
import type { Vec3 } from '../../game/terrain/terrainLighting';
import { MAP_EDIT_KEYS } from './mapKeys';
import { l10n } from '../../core/l10n';

export interface TerrainControlTarget {
  camera: RtsCameraState;
  getRay(x: number, y: number): Ray;
  pickGround(x: number, y: number): Vec3 | undefined;
  onChange(): void;
  frameMap(): void;
  onModeKey(key: string): void;
  toggleHelp(): void;
  closeHelp(): void;
  claimsPointer?(event: PointerEvent): boolean;
}

export interface TerrainControls {
  update(seconds: number): boolean;
  dispose(): void;
}

const KEY_TURN_RATE = Math.PI / 2;
const KEY_PITCH_RATE = 0.8;
const WHEEL_PITCH_STEP = 0.05;
const CLICK_SLOP = 4;

const PAN_KEYS: Record<string, [number, number]> = {
  KeyW: [1, 0],
  ArrowUp: [1, 0],
  KeyS: [-1, 0],
  ArrowDown: [-1, 0],
  KeyA: [0, -1],
  ArrowLeft: [0, -1],
  KeyD: [0, 1],
  ArrowRight: [0, 1],
};
const HELD_KEYS = new Set([...Object.keys(PAN_KEYS), 'KeyQ', 'KeyE', 'KeyR', 'KeyF']);
const MODE_KEYS: Record<string, string> = {
  KeyT: 'T',
  KeyV: 'V',
  KeyB: 'B',
  KeyX: 'X',
  KeyN: 'N',
  KeyC: 'C',
  KeyM: 'M',
  KeyP: 'P',
  KeyH: 'H',
  KeyG: 'G',
};

export const CONTROL_HELP: readonly [string, string][] = [
  [l10n.t('W A S D, arrows'), l10n.t('pan along the ground')],
  [l10n.t('Right drag, or left drag with nothing placed on the playground'), l10n.t('drag the ground')],
  [l10n.t('Wheel'), l10n.t('zoom toward the pointer')],
  [l10n.t('Middle drag, Alt+drag, Q / E'), l10n.t('turn about the focus')],
  [l10n.t('R / F, Ctrl+wheel'), 'pitch'],
  [l10n.t('Middle click'), l10n.t('reset turn and pitch')],
  [l10n.t('Double click'), l10n.t('go to the spot')],
  ['Home', l10n.t('frame the map')],
  ['T', l10n.t('time of day')],
  ['V', l10n.t('water: game or mint2 viewer')],
  ['B', l10n.t('shore waves on or off')],
  ['X', l10n.t('3D waves on or off')],
  ['N', l10n.t('normal-map relief on or off')],
  [l10n.t('C / Shift+M'), l10n.t('cloud / macro texture on or off (M alone measures)')],
  ['P', l10n.t('objects as models or markers')],
  ['H', l10n.t('house colour: none, as mint2\'s map view, or the owner\'s')],
  ['Shift+G', l10n.t('shadows on or off (G alone shows the grid)')],
  [l10n.t('?, Escape'), l10n.t('show, hide this help')],
];

export const attachTerrainControls = (canvas: HTMLCanvasElement, target: TerrainControlTarget): TerrainControls => {
  const held = new Set<string>();
  let drag:
    | { kind: 'pan'; pointer: number; grabbed: Vec3 }
    | { kind: 'rotate'; pointer: number; x: number; y: number; travelled: number; isMiddle: boolean }
    | undefined;

  canvas.tabIndex = 0;

  const toCanvas = (event: MouseEvent): [number, number] => {
    const box = canvas.getBoundingClientRect();

    return [
      (event.clientX - box.left) / Math.max(box.width, 1),
      (event.clientY - box.top) / Math.max(box.height, 1),
    ];
  };
  const updatePanInput = () => {
    let forward = 0;
    let right = 0;

    for (const code of held) {
      const axes = PAN_KEYS[code];

      if (axes) {
        forward += axes[0];
        right += axes[1];
      }
    }
    setPanInput(target.camera, Math.sign(forward), Math.sign(right));
    target.onChange();
  };

  const onPointerDown = (event: PointerEvent) => {
    canvas.focus();
    if (drag || target.claimsPointer?.(event)) {
      return;
    }

    const [x, y] = toCanvas(event);

    if (event.button === 1 || (event.button === 0 && event.altKey)) {
      drag = { kind: 'rotate', pointer: event.pointerId, x: event.clientX, y: event.clientY, travelled: 0, isMiddle: event.button === 1 };
    } else if (event.button === 0 || event.button === 2) {
      const grabbed = target.pickGround(x, y) ?? hitPlane(target.getRay(x, y), target.camera.focus[2]);

      if (!grabbed) {
        return;
      }
      drag = { kind: 'pan', pointer: event.pointerId, grabbed };
    } else {
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointer) {
      return;
    }
    if (drag.kind === 'pan') {
      const [x, y] = toCanvas(event);

      dragGround(target.camera, drag.grabbed, target.getRay(x, y));
    } else {
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;

      drag.travelled += Math.abs(dx) + Math.abs(dy);
      drag.x = event.clientX;
      drag.y = event.clientY;
      rotateCamera(target.camera, dx, dy);
    }
    target.onChange();
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointer) {
      return;
    }
    if (drag.kind === 'rotate' && drag.isMiddle && drag.travelled <= CLICK_SLOP) {
      resetOrientation(target.camera);
      target.onChange();
    }
    drag = undefined;
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  };
  const onWheel = (event: WheelEvent) => {
    event.preventDefault();

    const notches = -event.deltaY / (event.deltaMode === 1 ? 3 : event.deltaMode === 2 ? 1 : 100);

    if (event.ctrlKey) {
      setPitch(target.camera, target.camera.pitch - notches * WHEEL_PITCH_STEP);
    } else {
      const [x, y] = toCanvas(event);
      const point = target.pickGround(x, y) ?? hitPlane(target.getRay(x, y), target.camera.focus[2]);

      zoomCamera(target.camera, notches, point);
    }
    target.onChange();
  };
  const onDoubleClick = (event: MouseEvent) => {
    const [x, y] = toCanvas(event);
    const point = target.pickGround(x, y);

    if (point) {
      jumpTo(target.camera, point);
      target.onChange();
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key === '?') {
      target.toggleHelp();
    } else if (event.key === 'Escape') {
      target.closeHelp();
    } else if (event.code === 'Home') {
      target.frameMap();
    } else if (MODE_KEYS[event.code] && !event.repeat) {
      target.onModeKey(MODE_KEYS[event.code]);
    } else if (HELD_KEYS.has(event.code)) {
      held.add(event.code);
      updatePanInput();
    } else if (MAP_EDIT_KEYS.has(event.key)) {
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (held.delete(event.code)) {
      updatePanInput();
    }
  };
  const onBlur = () => {
    held.clear();
    updatePanInput();
  };
  const onContextMenu = (event: Event) => event.preventDefault();

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('dblclick', onDoubleClick);
  canvas.addEventListener('keydown', onKeyDown);
  canvas.addEventListener('keyup', onKeyUp);
  canvas.addEventListener('blur', onBlur);
  canvas.addEventListener('contextmenu', onContextMenu);

  return {
    update(seconds) {
      const turn = (held.has('KeyQ') ? 1 : 0) - (held.has('KeyE') ? 1 : 0);
      const tilt = (held.has('KeyR') ? 1 : 0) - (held.has('KeyF') ? 1 : 0);

      if (turn) {
        rotateCamera(target.camera, (-turn * KEY_TURN_RATE * seconds) / (0.008 * 0.5), 0);
      }
      if (tilt) {
        setPitch(target.camera, target.camera.pitch + tilt * KEY_PITCH_RATE * seconds);
      }
      return held.size > 0;
    },
    dispose() {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDoubleClick);
      canvas.removeEventListener('keydown', onKeyDown);
      canvas.removeEventListener('keyup', onKeyUp);
      canvas.removeEventListener('blur', onBlur);
      canvas.removeEventListener('contextmenu', onContextMenu);
    },
  };
};
