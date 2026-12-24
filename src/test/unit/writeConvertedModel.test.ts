import * as assert from 'assert';
import path from 'path';
import type { Uri } from 'vscode';
import { createGltfBuilder } from '../../formats/gltf/createGltfBuilder';
import type { GltfDocument } from '../../formats/gltf/gltfDocument';
import { readGltf } from '../../formats/gltf/readGltf';
import { readGltfImages } from '../../formats/gltf/readGltfImages';
import { writeGlb } from '../../formats/gltf/writeGlb';
import { encodePng } from '../../node/png';
import { buildChunk, concatBytes, encodeName, meshHeader } from './w3dSynth';
import { requireWithVscode } from './requireWithVscode';

const makeUri = (filePath: string): Uri => ({ scheme: 'file', path: filePath, fsPath: filePath, toString: () => `file://${filePath}` }) as unknown as Uri;

const writes: string[] = [];
const warnings: string[] = [];
const existing = new Set<string>();

const vscodeStub = {
  Uri: { joinPath: (base: Uri, ...parts: string[]) => makeUri(path.posix.join(base.path, ...parts)) },
  window: {
    showWarningMessage: async (text: string) => {
      warnings.push(text);
      return undefined;
    },
  },
  workspace: {
    fs: {
      stat: async (uri: Uri) => {
        if (!existing.has(uri.path)) {
          throw new Error('not there');
        }
      },
      writeFile: async (uri: Uri) => {
        writes.push(uri.path);
      },
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { writeConvertedModel, toTextureName } = requireWithVscode(vscodeStub, () =>
  require('../../features/modelBridge/writeConvertedModel') as typeof import('../../features/modelBridge/writeConvertedModel'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const buildModel = (...textures: string[]) =>
  buildChunk(
    0x000,
    concatBytes(
      buildChunk(0x01f, meshHeader('BODY', 'ROCK')),
      buildChunk(0x030, concatBytes(...textures.map((name) => buildChunk(0x031, buildChunk(0x032, encodeName(name, name.length + 1)), true))), true),
    ),
    true,
  );

const png = encodePng({ width: 4, height: 4, pixels: new Uint8Array(64).fill(255) });

const readImages = (...names: string[]) => {
  const { document } = JSON.parse(JSON.stringify(createGltfBuilder('test'))) as { document: GltfDocument };
  const images = names.map((name) => ({ name, bufferView: 0, mimeType: 'image/png' }));
  const read = readGltf(writeGlb({ ...document, images, bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: png.length }] }, png));

  assert.ok(!('error' in read));
  return readGltfImages(read);
};

const write = async (textures: string[], imageNames: string[], readOnly: string[] = []) => {
  const logged: string[] = [];
  const outcome = await writeConvertedModel({
    source: 'rock.glb',
    target: makeUri('/mod/art/rock.w3d'),
    files: [
      { file: 'rock.w3d', bytes: buildModel(...textures) },
      { file: 'rock_walk.w3d', bytes: new Uint8Array(1) },
    ],
    findings: [],
    images: readImages(...imageNames),
    textureTarget: 'DXT5',
    written: new Set(),
    isReadOnly: (uri) => readOnly.includes(uri.path),
    run: { log: (line: string) => logged.push(line), decodeImage: async () => undefined } as never,
  });

  return { outcome, logged };
};

suite('writing a converted model', () => {
  setup(() => {
    writes.length = 0;
    warnings.length = 0;
    existing.clear();
  });

  test('an image named as a path writes its texture into the model\'s folder', async () => {
    const image = '../../../outside/evil.png';

    assert.strictEqual(toTextureName(image), 'evil.tga');
    assert.strictEqual(readImages(image)[0].name, 'evil.png');
    await write(['../../../outside/evil.tga', '..\\..\\other.tga'], [image, 'other']);
    assert.deepStrictEqual(writes, ['/mod/art/rock.w3d', '/mod/art/rock_walk.w3d', '/mod/art/evil.dds', '/mod/art/other.dds']);
  });

  test('a texture without an image leaves the others written', async () => {
    const { outcome, logged } = await write(['gone.tga', 'rock.tga'], ['rock']);

    assert.notStrictEqual(outcome, 'skipped');
    assert.ok(writes.includes('/mod/art/rock.dds'));
    assert.ok(logged.some((line) => line.includes('gone.tga')));
  });

  test('textures and clips already there are asked about before anything is written', async () => {
    existing.add('/mod/art/rock.dds').add('/mod/art/rock_walk.w3d');

    const { outcome } = await write(['rock.tga'], ['rock']);

    assert.strictEqual(warnings.length, 1);
    assert.strictEqual(outcome, 'skipped');
    assert.deepStrictEqual(writes, []);
  });

  test('a read-only texture or clip stays as it is', async () => {
    await write(['rock.tga'], ['rock'], ['/mod/art/rock.dds', '/mod/art/rock_walk.w3d']);

    assert.deepStrictEqual(writes, ['/mod/art/rock.w3d']);
  });
});
