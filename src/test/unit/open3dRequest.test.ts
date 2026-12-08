import * as assert from 'assert';
import { createOpen3dRequest } from '../../webview/map/open3dRequest';

suite('Map page 3D view asked for before the map arrives', () => {
  test('waits for the map and builds the 3D view once a map with heights arrives', () => {
    const request = createOpen3dRequest();

    assert.strictEqual(request.ask(false, false), 'wait');
    assert.strictEqual(request.isHeld, true);
    assert.strictEqual(request.takeHeld(), true);
    assert.strictEqual(request.ask(true, true), 'build');
    assert.strictEqual(request.isHeld, false);
  });

  test('says a map arriving without a height map has none', () => {
    const request = createOpen3dRequest();

    request.ask(false, false);
    assert.strictEqual(request.takeHeld(), true);
    assert.strictEqual(request.ask(true, false), 'noHeights');
  });

  test('says a shown map without a height map has none, without waiting', () => {
    const request = createOpen3dRequest();

    assert.strictEqual(request.ask(true, false), 'noHeights');
    assert.strictEqual(request.takeHeld(), false);
  });

  test('builds nothing once the request is dropped', () => {
    const request = createOpen3dRequest();

    request.ask(false, false);
    request.drop();
    assert.strictEqual(request.takeHeld(), false);
  });

  test('builds nothing for a map arriving when no request was held', () => {
    assert.strictEqual(createOpen3dRequest().takeHeld(), false);
  });
});
