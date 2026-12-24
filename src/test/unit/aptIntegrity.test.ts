import * as assert from 'assert';
import { addTexture, setShapeGeometry } from '../../formats/apt/aptAssets';
import { createAptMovie } from '../../formats/apt/aptCreate';
import { fitRunTo, parseRu } from '../../formats/apt/aptGeometry';
import { checkMovie } from '../../formats/apt/aptIntegrity';
import { parseConst } from '../../formats/apt/aptMovie';
import { applyAptEdit } from '../../formats/apt/writer/applyAptEdit';
import { AptImage } from '../../formats/apt/writer/aptImage';

const buildIntactMovie = () => {
  const created = createAptMovie({
    width: 100,
    height: 100,
    exports: ['Panel'],
  });
  const image = new AptImage(created.apt);
  const at = parseConst(created.constFile).movieOffset;
  const files = new Map<string, Uint8Array>([
    ['Menu.const', created.constFile],
    ['Menu.dat', created.dat],
  ]);
  const texture = addTexture(
    image,
    at,
    'Menu',
    String.fromCharCode(...created.dat),
    {
      width: 4,
      height: 4,
      pixels: new Uint8Array(64),
    },
  );

  texture.files.forEach((bytes, path) => files.set(path, bytes));

  const shape = applyAptEdit(image, at, {
    kind: 'addCharacter',
    type: 'shape',
  }).character!;
  const [run] = parseRu('c\ns s:255:255:255:255\nt 0:0:4:0:0:4\n');

  setShapeGeometry(image, at, 'Menu', shape, [
    fitRunTo(run, texture.id, [0, 0, 4, 4]),
  ]).forEach((bytes, path) => files.set(path, bytes));
  return { image, at, files, texture: texture.id, shape };
};

const check = (image: AptImage, files: Map<string, Uint8Array>, findText?: (label: string) => string | undefined) =>
  checkMovie({
    findText,
    name: 'Menu',
    apt: image.bytes,
    read: async (relative) =>
      [...files].find(
        ([path]) => path.toLowerCase() === relative.toLowerCase(),
      )?.[1],
    list: async (relative) => {
      const prefix = relative.toLowerCase() + '/';
      const names = [...files.keys()]
        .filter((path) => path.toLowerCase().startsWith(prefix))
        .map((path) => path.slice(prefix.length));

      return names.length ? names : undefined;
    },
  });

const messages = async (image: AptImage, files: Map<string, Uint8Array>) =>
  (await check(image, files)).map(
    (problem) => `${problem.severity}: ${problem.message}`,
  );

suite('APT integrity', () => {
  test('a movie that holds together has nothing to report', async () => {
    const { image, files } = buildIntactMovie();

    assert.deepStrictEqual(await messages(image, files), []);
  });

  test('a geometry file larger than a function call can take as arguments still checks', async () => {
    const { image, files, shape } = buildIntactMovie();
    const path = `Menu_geometry/${shape}.ru`;

    files.set(path, Buffer.concat([files.get(path)!, Buffer.alloc(300000, 10)]));

    assert.deepStrictEqual(await messages(image, files), []);
  });

  test('a geometry file may sample an imported character', async () => {
    const { image, at, files, shape } = buildIntactMovie();
    const imported = applyAptEdit(image, at, {
      kind: 'addImport',
      movie: 'Shared',
      name: 'Backdrop',
    }).character!;
    const [run] = parseRu('c\ns s:255:255:255:255\nt 0:0:4:0:0:4\n');

    setShapeGeometry(image, at, 'Menu', shape, [
      fitRunTo(run, imported, [0, 0, 4, 4]),
    ]).forEach((bytes, path) => files.set(path, bytes));

    assert.deepStrictEqual(
      (await messages(image, files)).filter((message) => message.includes('samples')),
      [],
    );
  });

  test('missing and left over files are found, each once', async () => {
    const { image, files, texture, shape } = buildIntactMovie();

    files.delete(`art/textures/apt_menu_${texture}.tga`);
    files.delete(`Menu_geometry/${shape}.ru`);
    files.set('Menu_geometry/99.ru', new Uint8Array());
    files.set('art/textures/apt_menu_42.tga', new Uint8Array());

    assert.deepStrictEqual(await messages(image, files), [
      `error: #${texture} image: its texture art/textures/apt_menu_${texture}.tga is missing`,
      `error: #${shape} shape: its geometry Menu_geometry/${shape}.ru is missing`,
      'warning: Menu_geometry/99.ru belongs to no shape',
      'warning: art/textures/apt_menu_42.tga is used by no image',
    ]);
  });

  test('an image without a .dat line, and a style sampling a non-image, are errors', async () => {
    const { image, at, files, texture, shape } = buildIntactMovie();

    files.set(
      'Menu.dat',
      Uint8Array.from('; Created by AptToBigc.\r\n', (c) => c.charCodeAt(0)),
    );
    setShapeGeometry(image, at, 'Menu', shape, [
      fitRunTo(
        parseRu('c\ns s:1:1:1:1\nt 0:0:1:0:0:1\n')[0],
        shape,
        [0, 0, 1, 1],
      ),
    ]).forEach((bytes, path) => files.set(path, bytes));

    const found = await messages(image, files);

    assert.ok(
      found.includes(
        `error: #${texture} image: Menu.dat has no line for texture ${texture}`,
      ),
    );
    assert.ok(
      found.includes(
        `error: #${shape} shape: Menu_geometry/${shape}.ru samples #${shape}, which is not an image`,
      ),
    );
    assert.ok(
      found.includes(
        `warning: art/textures/apt_menu_${texture}.tga is used by no image`,
      ),
    );
  });

  test('without its .const the movie is reported as unloadable, and nothing else', async () => {
    const { image, files } = buildIntactMovie();

    files.delete('Menu.const');
    assert.deepStrictEqual(await messages(image, files), [
      'error: Menu.const is missing: the movie cannot be loaded',
    ]);
  });

  test('a field naming a text no string table holds is reported with its key', async () => {
    const { image, at, files } = buildIntactMovie();
    const add = (text: string, variable?: string) => {
      const id = applyAptEdit(image, at, { kind: 'addCharacter', type: 'editText' }).character!;

      applyAptEdit(image, at, { kind: 'character', id, change: { field: 'text', value: text } });
      if (variable) {
        applyAptEdit(image, at, { kind: 'character', id, change: { field: 'variable', value: variable } });
      }
      return id;
    };
    const missing = add('$StartQuest&dropShadow');
    const bound = add('$Later', 'label');

    add('$SoloPlay');
    add('Plain');

    const find = (label: string) => (label.toLowerCase() === 'apt:soloplay' ? 'Play alone' : undefined);
    const found = (await check(image, files, find)).filter(({ textKey }) => textKey !== undefined);

    assert.deepStrictEqual(
      found.map(({ severity, character, textKey }) => ({ severity, character, textKey })),
      [
        { severity: 'warning', character: missing, textKey: '$StartQuest' },
        { severity: 'info', character: bound, textKey: '$Later' },
      ],
    );
    assert.match(found[0].message, /APT:StartQuest/);
    assert.ok((await check(image, files)).every(({ textKey }) => textKey === undefined), 'no table loaded, nothing to say');
  });
});
