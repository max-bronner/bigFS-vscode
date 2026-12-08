import * as assert from 'assert';
import { startPreviewWorkerOnce } from '../../webview/map/generator/startPreviewWorker';

suite('Map preview worker start', () => {
  test('a preview asked for while the worker starts waits for that worker, which starts and is wired once', async () => {
    let finishStart: (worker: string) => void = () => undefined;
    let starts = 0;
    const wired: string[] = [];
    const ensureWorker = startPreviewWorkerOnce(
      () => {
        starts++;
        return new Promise<string>((resolve) => (finishStart = resolve));
      },
      (worker) => wired.push(worker)
    );

    const first = ensureWorker();
    const second = ensureWorker();

    finishStart('worker');
    assert.deepStrictEqual(await Promise.all([first, second]), ['worker', 'worker']);
    assert.strictEqual(await ensureWorker(), 'worker');
    assert.strictEqual(starts, 1);
    assert.deepStrictEqual(wired, ['worker']);
  });

  test('a page that forbids workers wires nothing and answers every call with none', async () => {
    let wires = 0;
    const ensureWorker = startPreviewWorkerOnce(
      () => Promise.resolve(undefined),
      () => wires++
    );

    assert.strictEqual(await ensureWorker(), undefined);
    assert.strictEqual(await ensureWorker(), undefined);
    assert.strictEqual(wires, 0);
  });
});
