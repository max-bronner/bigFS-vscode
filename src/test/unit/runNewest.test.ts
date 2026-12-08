import * as assert from 'assert';
import { runNewest } from '../../core/runNewest';

suite('runNewest', () => {
  test('uses only the newest result when an older read finishes last', async () => {
    const finishes: ((value: string) => void)[] = [];
    const used: string[] = [];
    const refresh = runNewest(
      () => new Promise<string>((resolve) => finishes.push(resolve)),
      (value) => {
        used.push(value);
      },
    );

    const older = refresh();
    const newer = refresh();

    finishes[1]('second drawing');
    finishes[0]('first drawing');
    assert.deepStrictEqual(await Promise.all([older, newer]), ['second drawing', 'second drawing']);
    assert.deepStrictEqual(used, ['second drawing']);
  });

  test('an older read that fails after a newer one started resolves with the newer result instead of failing', async () => {
    const reads: { resolve: (value: string) => void; reject: (error: Error) => void }[] = [];
    const used: string[] = [];
    const refresh = runNewest(
      () => new Promise<string>((resolve, reject) => reads.push({ resolve, reject })),
      (value) => {
        used.push(value);
      },
    );

    const older = refresh();
    const newer = refresh();

    reads[0].reject(new Error('The file went away'));
    reads[1].resolve('second drawing');
    assert.deepStrictEqual(await Promise.all([older, newer]), ['second drawing', 'second drawing']);
    assert.deepStrictEqual(used, ['second drawing']);
  });
});
