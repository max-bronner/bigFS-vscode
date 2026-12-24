import * as assert from 'assert';
import { followPointer } from '../../webview/shared/followPointer';

type Listener = (event: unknown) => void;

const createTarget = () => {
  const listeners = new Map<string, Set<Listener>>();

  return {
    addEventListener: (type: string, listener: Listener) => listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)),
    removeEventListener: (type: string, listener: Listener) => listeners.get(type)?.delete(listener),
    fire: (type: string, clientX = 0) => [...(listeners.get(type) ?? [])].forEach((listener) => listener({ type, clientX })),
  };
};

const withDocument = (run: (document: ReturnType<typeof createTarget>) => void) => {
  const global = globalThis as { document?: unknown };
  const saved = global.document;
  const document = createTarget();

  global.document = document;
  try {
    run(document);
  } finally {
    global.document = saved;
  }
};

suite('Following the pointer', () => {
  test('moves are followed until the release, which ends the press once and not as cancelled', () => {
    withDocument((document) => {
      const moves: number[] = [];
      const ends: boolean[] = [];

      followPointer((event) => moves.push(event.clientX), (_event, isCancelled) => ends.push(isCancelled));
      document.fire('pointermove', 1);
      document.fire('pointerup', 2);
      document.fire('pointermove', 3);
      document.fire('pointerup', 4);
      assert.deepStrictEqual(moves, [1]);
      assert.deepStrictEqual(ends, [false]);
    });
  });

  test('a captured press is cancelled when the element loses the capture first, and the release after it ends nothing', () => {
    withDocument((document) => {
      const element = { ...createTarget(), captured: [] as number[], setPointerCapture(pointerId: number) { this.captured.push(pointerId); } };
      const ends: boolean[] = [];

      followPointer(() => undefined, (_event, isCancelled) => ends.push(isCancelled), { element: element as unknown as HTMLElement, pointerId: 7 });
      assert.deepStrictEqual(element.captured, [7]);
      element.fire('lostpointercapture');
      document.fire('pointerup');
      assert.deepStrictEqual(ends, [true]);

      followPointer(() => undefined, (_event, isCancelled) => ends.push(isCancelled), { element: element as unknown as HTMLElement, pointerId: 8 });
      document.fire('pointerup');
      element.fire('lostpointercapture');
      assert.deepStrictEqual(ends, [true, false]);
    });
  });
});
