import * as assert from 'assert';
import { describeDrawing } from '../../webview/objectGraph/describeDrawing';

suite('Graph status line', () => {
  test('counts one node and one wire in the singular', () => {
    assert.ok(describeDrawing({ nodes: 1, wires: 1, hiddenSounds: 1, concepts: [], hasPorts: true }).startsWith('1 node, 1 wire (1 sound hidden). Drag a port'));
  });

  test('leaves out how to rewire when nothing drawn has a port', () => {
    assert.strictEqual(
      describeDrawing({ nodes: 2, wires: 0, hiddenSounds: 0, concepts: ['look'], hasPorts: false }),
      '2 nodes, 0 wires, only look. Shift-drag to select; drag the background to pan.',
    );
  });
});
