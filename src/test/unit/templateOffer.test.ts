import * as assert from 'assert';
import { offerTemplatesWhenReady } from '../../features/map/templateOffer';

suite('Map template offer', () => {
  test('the templates go again once the index is ready, where the first message went before it was', async () => {
    let ready = () => undefined as void;
    const isReady = new Promise<void>((resolve) => (ready = resolve));
    let indexed: string[] = [];
    const sent: string[][] = [];
    const offering = offerTemplatesWhenReady(() => isReady, () => indexed, indexed, (templates) => sent.push(templates));

    await Promise.resolve();
    assert.deepStrictEqual(sent, [], 'nothing goes before the index is ready');

    indexed = ['TestKnight', 'TestTree'];
    ready();
    await offering;
    assert.deepStrictEqual(sent, [['TestKnight', 'TestTree']]);
  });

  test('a page sent the whole list already is sent nothing more', async () => {
    const sent: string[][] = [];

    await offerTemplatesWhenReady(async () => undefined, () => ['TestKnight'], ['TestKnight'], (templates) => sent.push(templates));
    assert.deepStrictEqual(sent, []);
  });
});
