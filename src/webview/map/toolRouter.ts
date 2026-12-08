import { findToolByKey, isToolEnabled } from './mapTools';
import type { MapToolId, ToolContext } from './mapTools';

export interface ToolEvents {
  pointerdown: PointerEvent;
  pointermove: PointerEvent;
  pointerup: PointerEvent;
  pointerleave: PointerEvent;
  pointercancel: PointerEvent;
  keydown: KeyboardEvent;
  wheel: WheelEvent;
}

export type ToolHandler = { [K in keyof ToolEvents]?: (event: ToolEvents[K]) => void } & {
  claimsPointer?(event: PointerEvent): boolean;
};

export type RouterView = '2d' | '3d';

export interface ToolRouter {
  readonly tool: MapToolId;
  setTool(tool: MapToolId): void;
  setHandler(tool: MapToolId, view: RouterView, handler: ToolHandler | undefined): void;
  dispatch<K extends keyof ToolEvents>(view: RouterView, name: K, event: ToolEvents[K]): void;
  claimsPointer(view: RouterView, event: PointerEvent): boolean;
  listen(target: HTMLElement, view: RouterView): () => void;
}

export const createToolRouter = (initial: MapToolId): ToolRouter => {
  let tool = initial;
  const handlers = new Map<string, ToolHandler>();
  const find = (view: RouterView) => handlers.get(`${tool}|${view}`);

  const router: ToolRouter = {
    get tool() {
      return tool;
    },
    setTool(next) {
      tool = next;
    },
    setHandler(owner, view, handler) {
      if (handler) {
        handlers.set(`${owner}|${view}`, handler);
      } else {
        handlers.delete(`${owner}|${view}`);
      }
    },
    dispatch(view, name, event) {
      (find(view)?.[name] as ((event: ToolEvents[typeof name]) => void) | undefined)?.(event);
    },
    claimsPointer: (view, event) => !!find(view)?.claimsPointer?.(event),
    listen(target, view) {
      const names: [keyof ToolEvents, AddEventListenerOptions][] = [
        ['pointerdown', {}],
        ['pointermove', {}],
        ['pointerup', {}],
        ['pointerleave', {}],
        ['pointercancel', {}],
        ['keydown', { capture: true }],
        ['wheel', { capture: true, passive: false }],
      ];
      const listeners = names.map(([name, options]) => {
        const listener = (event: Event) => router.dispatch(view, name, event as ToolEvents[typeof name]);

        target.addEventListener(name, listener, options);
        return () => target.removeEventListener(name, listener, options);
      });

      return () => listeners.forEach((remove) => remove());
    },
  };

  return router;
};

export type PageKeyAction =
  | { kind: 'tool'; tool: MapToolId }
  | { kind: 'toolRefused'; tool: MapToolId }
  | { kind: 'selectAll' }
  | { kind: 'selectNone' };

export type PageKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'repeat'>;

export const getPageKeyAction = (
  event: PageKey,
  isTyping: boolean,
  context: ToolContext,
): PageKeyAction | undefined => {
  if (isTyping || event.altKey) {
    return undefined;
  }
  if (event.ctrlKey || event.metaKey) {
    if (event.key.toLowerCase() !== 'a') {
      return undefined;
    }
    return event.shiftKey ? { kind: 'selectNone' } : { kind: 'selectAll' };
  }

  const tool = event.repeat || event.shiftKey ? undefined : findToolByKey(event.key);

  if (!tool) {
    return undefined;
  }
  return isToolEnabled(tool.id, context) ? { kind: 'tool', tool: tool.id } : { kind: 'toolRefused', tool: tool.id };
};
