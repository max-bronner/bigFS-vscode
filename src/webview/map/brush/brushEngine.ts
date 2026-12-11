import type { ToolHandler } from '../toolRouter';
import type { ToolViewport } from '../toolViewport';
import { getDabSpacing, listDabs, stepBrushSize, stepBrushStrength } from './brushCore';
import type { BrushSettings } from './brushCore';
import type { BrushCursor } from './brushCursor';

export type BrushPoint = readonly [number, number];

export interface BrushStrokeTarget {
  readonly kind: 'dabs' | 'airbrush' | 'drag';
  refuse(): string | undefined;
  begin(at: BrushPoint, isInverted: boolean): void;
  dab(at: BrushPoint, isInverted: boolean): void;
  dabAtPointer?(at: BrushPoint, isInverted: boolean): void;
  drag?(at: BrushPoint): void;
  flush(): void;
  end(at: BrushPoint): void;
  cancel(): void;
  pick?(at: BrushPoint): string | undefined;
  getDragLine?(): { from: BrushPoint; to: BrushPoint; isWarned: boolean } | undefined;
  getWait?(): StrokeWait | undefined;
}

export interface StrokeWait {
  reason: string;
  done: Promise<unknown>;
}

export const holdStroke = (
  target: BrushStrokeTarget,
  done: Promise<unknown>,
  notify: (message: string) => void,
  onPlayed: () => void = () => undefined,
): BrushStrokeTarget => {
  const calls: ((to: BrushStrokeTarget) => void)[] = [];
  let mode: 'held' | 'live' | 'dropped' = 'held';

  const play = (call: (to: BrushStrokeTarget) => void) => {
    if (mode === 'live') {
      call(target);
    } else if (mode === 'held') {
      calls.push(call);
    }
  };
  const replay = () => {
    if (mode !== 'held') {
      return;
    }

    const refusal = target.refuse();

    if (refusal) {
      mode = 'dropped';
      calls.length = 0;
      notify(refusal);
      return;
    }
    mode = 'live';
    onPlayed();

    const held = calls.splice(0);

    held.forEach((call) => call(target));
    if (held.length) {
      target.flush();
    }
  };

  void done.then(replay, replay);
  return {
    kind: target.kind,
    refuse: () => undefined,
    begin: (at, isInverted) => play((to) => to.begin(at, isInverted)),
    dab: (at, isInverted) => play((to) => to.dab(at, isInverted)),
    ...(target.dabAtPointer && { dabAtPointer: (at: BrushPoint, isInverted: boolean) => play((to) => to.dabAtPointer!(at, isInverted)) }),
    ...(target.drag && { drag: (at: BrushPoint) => play((to) => to.drag!(at)) }),
    flush() {
      if (mode === 'live') {
        target.flush();
      }
    },
    end(at) {
      play((to) => {
        to.flush();
        to.end(at);
      });
    },
    cancel() {
      if (mode === 'live') {
        target.cancel();
      }
      mode = 'dropped';
      calls.length = 0;
    },
    ...(target.pick && { pick: (at: BrushPoint) => target.pick!(at) }),
    getDragLine: () => (mode === 'live' ? target.getDragLine?.() : undefined),
  };
};

export interface BrushEngineHost {
  readonly settings: BrushSettings;
  onSettingsChanged(): void;
  getTarget(): BrushStrokeTarget;
  getBorder(): number;
  onCursorChanged(): void;
  notify(message: string): void;
  withdraw?(message: string): void;
  stepSize?(direction: 1 | -1): void;
}

export interface BrushEngine {
  handlerFor(viewport: ToolViewport): ToolHandler;
  keydown(event: KeyboardEvent): boolean;
  keyup(event: KeyboardEvent): void;
  readonly cursor: BrushCursor | undefined;
  cancel(): boolean;
  hide(): void;
  isBusy(): boolean;
  readonly frameTimes: readonly number[];
}

const CELL_SIZE = 10;

export const createBrushEngine = (host: BrushEngineHost): BrushEngine => {
  let pointer: { clientX: number; clientY: number; viewport: ToolViewport } | undefined;
  let world: [number, number] | undefined;
  let isShift = false;
  let stroke: { id: number; viewport: ToolViewport; target: BrushStrokeTarget; last: BrushPoint; carry: number; frame: number } | undefined;
  let frameTimes: number[] = [];

  const stepSize = (direction: 1 | -1) => {
    if (host.stepSize) {
      host.stepSize(direction);
    } else {
      host.settings.size = stepBrushSize(host.settings.size, direction);
    }
  };

  const toPoint = ([x, y]: readonly [number, number]): BrushPoint => [x / CELL_SIZE + host.getBorder(), y / CELL_SIZE + host.getBorder()];

  const readWorld = () => {
    if (!pointer) {
      return undefined;
    }
    return pointer.viewport.toWorld(pointer.clientX, pointer.clientY);
  };

  const runFrame = () => {
    if (!stroke) {
      return;
    }

    const started = performance.now();
    const ground = readWorld();

    if (ground) {
      world = ground;

      const at = toPoint(ground);

      if (stroke.target.kind === 'drag') {
        stroke.target.drag?.(at);
      } else {
        const run = listDabs(stroke.last, at, getDabSpacing(host.settings.size), stroke.carry);

        run.dabs.forEach((dab) => stroke!.target.dab(dab, isShift));
        if (!run.dabs.length && stroke.target.kind === 'airbrush') {
          stroke.target.dab(at, isShift);
        }
        if (run.carry > 0 && (at[0] !== stroke.last[0] || at[1] !== stroke.last[1])) {
          stroke.target.dabAtPointer?.(at, isShift);
        }
        stroke.carry = run.carry;
        stroke.last = at;
      }
    }
    stroke.target.flush();
    frameTimes.push(performance.now() - started);
    host.onCursorChanged();
  };

  const loop = () => {
    if (!stroke) {
      return;
    }
    runFrame();
    stroke.frame = requestAnimationFrame(loop);
  };

  const finish = (isCancelled: boolean) => {
    const done = stroke;

    if (!done) {
      return false;
    }
    cancelAnimationFrame(done.frame);
    if (done.viewport.element.hasPointerCapture?.(done.id)) {
      done.viewport.element.releasePointerCapture(done.id);
    }
    if (isCancelled) {
      stroke = undefined;
      done.target.cancel();
    } else {
      runFrame();
      stroke = undefined;
      done.target.end(world ? toPoint(world) : done.last);
    }
    host.onCursorChanged();
    return true;
  };

  const track = (event: PointerEvent, viewport: ToolViewport) => {
    pointer = { clientX: event.clientX, clientY: event.clientY, viewport };
    isShift = event.shiftKey;
    world = viewport.toWorld(event.clientX, event.clientY) ?? world;
  };

  const engine: BrushEngine = {
    handlerFor(viewport) {
      return {
        claimsPointer: (event) => event.button === 0 && !event.altKey,
        pointerdown(event) {
          if (event.button !== 0 || event.altKey) {
            return;
          }
          track(event, viewport);

          const target = host.getTarget();
          const refusal = target.refuse();

          if (refusal) {
            host.notify(refusal);
            return;
          }
          if (!world || stroke) {
            return;
          }
          viewport.element.setPointerCapture?.(event.pointerId);

          const at = toPoint(world);
          const wait = target.getWait?.();

          if (wait) {
            host.notify(wait.reason);
          }

          const held = wait ? holdStroke(target, wait.done, host.notify, () => host.withdraw?.(wait.reason)) : target;

          stroke = { id: event.pointerId, viewport, target: held, last: at, carry: 0, frame: 0 };
          frameTimes = [];
          held.begin(at, isShift);
          if (held.kind !== 'drag') {
            held.dab(at, isShift);
          }
          held.flush();
          stroke.frame = requestAnimationFrame(loop);
          host.onCursorChanged();
        },
        pointermove(event) {
          track(event, viewport);
          if (!stroke) {
            host.onCursorChanged();
          }
        },
        pointerup(event) {
          if (stroke && event.pointerId === stroke.id) {
            track(event, viewport);
            finish(false);
          }
        },
        pointercancel(event) {
          if (stroke && event.pointerId === stroke.id) {
            finish(true);
          }
        },
        pointerleave() {
          if (!stroke) {
            pointer = undefined;
            world = undefined;
            host.onCursorChanged();
          }
        },
        wheel(event) {
          if (!event.altKey || !event.deltaY) {
            return;
          }
          event.preventDefault();
          event.stopImmediatePropagation();
          stepSize(event.deltaY < 0 ? 1 : -1);
          host.onSettingsChanged();
          host.onCursorChanged();
        },
      };
    },
    keydown(event) {
      if (event.key === 'Shift') {
        isShift = true;
        host.onCursorChanged();
        return false;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return false;
      }
      const bracket = event.code === 'BracketLeft' || event.key === '[' || event.key === '{' ? -1 : event.code === 'BracketRight' || event.key === ']' || event.key === '}' ? 1 : 0;

      if (bracket) {
        const direction = bracket > 0 ? 1 : -1;

        if (event.shiftKey) {
          host.settings.strength = stepBrushStrength(host.settings.strength, direction);
        } else {
          stepSize(direction);
        }
        host.onSettingsChanged();
        host.onCursorChanged();
        return true;
      }
      if (event.code === 'KeyI' && !event.repeat) {
        const picked = world && host.getTarget().pick?.(toPoint(world));

        if (picked) {
          host.notify(picked);
        }
        return !!picked;
      }
      if (event.key === 'Escape') {
        return finish(true);
      }
      return false;
    },
    keyup(event) {
      if (event.key === 'Shift') {
        isShift = false;
        host.onCursorChanged();
      }
    },
    get cursor() {
      if (!world) {
        return undefined;
      }

      const { size, softEdge, falloff, shape } = host.settings;
      const radius = size * CELL_SIZE;
      const line = stroke?.target.getDragLine?.();
      const toWorld = ([x, y]: BrushPoint): [number, number] => [(x - host.getBorder()) * CELL_SIZE, (y - host.getBorder()) * CELL_SIZE];

      return {
        centre: world,
        radius,
        inner: falloff === 'hard' ? radius : radius * (1 - softEdge),
        shape,
        isInverted: isShift,
        ...(line && { drag: { from: toWorld(line.from), to: toWorld(line.to), isWarned: line.isWarned } }),
      };
    },
    cancel: () => finish(true),
    hide() {
      finish(true);
      pointer = undefined;
      world = undefined;
    },
    isBusy: () => !!stroke,
    get frameTimes() {
      return frameTimes;
    },
  };

  return engine;
};
