import * as assert from 'assert';
import path from 'path';
import type { Uri } from 'vscode';
import { readDroppedUris } from '../../webview/converters/readDroppedUris';
import { requireWithVscode } from './requireWithVscode';

const FILE = 1;
const DIRECTORY = 2;

class FakeUri {
  constructor(
    readonly scheme: string,
    readonly path: string,
  ) {}

  get fsPath(): string {
    return this.path.replace(/^\/([a-z]):/i, (_, drive: string) => `${drive.toLowerCase()}:`);
  }

  toString(): string {
    return `${this.scheme}://${this.path.replace(/^\/([a-z]):/i, (_, drive: string) => `/${drive.toLowerCase()}%3A`)}`;
  }
}

const fromPath = (filePath: string) => {
  const slashed = filePath.replace(/\\/g, '/');

  return new FakeUri('file', slashed.startsWith('/') ? slashed : `/${slashed}`);
};

let folders: Record<string, [string, number][]> = {};

const vscodeStub = {
  FileType: { File: FILE, Directory: DIRECTORY },
  Uri: {
    parse: (text: string) => {
      const match = /^([a-z][a-z0-9+.-]*):(?:\/\/[^/]*)?(.*)$/i.exec(text);

      if (!match) {
        throw new Error(`Not a uri: ${text}`);
      }
      return new FakeUri(match[1].toLowerCase(), decodeURIComponent(match[2]));
    },
    file: fromPath,
    joinPath: (base: FakeUri, ...parts: string[]) => new FakeUri(base.scheme, path.posix.join(base.path, ...parts)),
  },
  workspace: {
    fs: {
      stat: (uri: Uri) => Promise.resolve({ type: folders[uri.path] ? DIRECTORY : FILE }),
      readDirectory: (uri: Uri) => Promise.resolve([...(folders[uri.path] ?? [])]),
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const collectDroppedUris = requireWithVscode(
  vscodeStub,
  () =>
    (
      require('../../features/converters/collectDroppedUris') as typeof import('../../features/converters/collectDroppedUris')
    ).collectDroppedUris,
);
/* eslint-enable @typescript-eslint/no-require-imports */

const NONE_LISTED = { image: [], upscale: [], cursor: [], video: [], strings: [], model: [] };

const makeTransfer = (data: Record<string, string>) => ({
  types: Object.keys(data),
  getData: (type: string) => data[type.toLowerCase()] ?? '',
});

suite('converter dropped uris', () => {
  test("a drop's uri list, VS Code's uri array and its path array are read, and anything malformed is left out", () => {
    const dropped = readDroppedUris(
      makeTransfer({
        'text/uri-list': '# a comment\r\nfile:///c%3A/mods/intro.mp4\r\n\r\nfile:///c%3A/mods/art\r\n',
        resourceurls: JSON.stringify(['bigfs:/mods/x.big/art/a.tga', 'file:///c%3A/mods/intro.mp4', 7, null, '']),
        codefiles: JSON.stringify(['C:\\mods\\lotr.str', { path: 'x' }]),
        Files: '',
      }),
    );

    assert.deepStrictEqual(dropped, {
      uris: ['bigfs:/mods/x.big/art/a.tga', 'file:///c%3A/mods/intro.mp4', 'file:///c%3A/mods/art'],
      paths: ['C:\\mods\\lotr.str'],
    });
    assert.deepStrictEqual(readDroppedUris(makeTransfer({ resourceurls: '{"not":"a list"', codefiles: '"x"' })), {
      uris: [],
      paths: [],
    });
    assert.deepStrictEqual(readDroppedUris(makeTransfer({ Files: '' })), { uris: [], paths: [] });
  });

  test("uris dropped on a card add the files its converter takes, walk folders and refuse other schemes", async () => {
    folders = {
      '/c:/mods/frames': [
        ['frame10.png', FILE],
        ['notes.txt', FILE],
        ['take2', DIRECTORY],
        ['frame2.png', FILE],
      ],
      '/c:/mods/frames/take2': [['intro.mp4', FILE]],
    };

    const result = await collectDroppedUris(
      [
        'file:///C:/mods/frames',
        'bigfs:/mods/x.big/movies/a.mp4',
        'untitled:Untitled-1',
        'https://example.com/b.mp4',
        'not a uri',
        42,
      ],
      ['C:\\mods\\outro.mp4', 'C:\\mods\\lotr.str'],
      { ...NONE_LISTED, video: ['file:///c%3A/mods/frames/frame2.png'] },
      'video',
    );

    assert.deepStrictEqual(result.added, [
      {
        converter: 'video',
        files: [
          { uri: 'file:///c%3A/mods/frames/frame10.png', name: 'frame10.png' },
          { uri: 'file:///c%3A/mods/frames/take2/intro.mp4', name: 'intro.mp4' },
          { uri: 'bigfs:///mods/x.big/movies/a.mp4', name: 'a.mp4' },
          { uri: 'file:///c%3A/mods/outro.mp4', name: 'outro.mp4' },
        ],
      },
    ]);
    assert.deepStrictEqual(result.skipped, ['lotr.str', '1 other file in frames']);
    assert.strictEqual(result.duplicates, 1);
    assert.deepStrictEqual(result.refused, ['untitled:Untitled-1', 'https://example.com/b.mp4', 'not a uri']);
    assert.strictEqual(result.isCut, false);
    assert.strictEqual(result.converter, 'video');
  });

  test('uris dropped beside the cards go each to the one converter that takes it', async () => {
    folders = {};

    const result = await collectDroppedUris(
      ['file:///mods/lotr.str', 'file:///mods/intro.mp4', 'file:///mods/a.png'],
      [],
      NONE_LISTED,
    );

    assert.deepStrictEqual(
      result.added.map(({ converter, files }) => [converter, files.map(({ name }) => name)]),
      [
        ['strings', ['lotr.str']],
        ['video', ['intro.mp4']],
      ],
    );
    assert.deepStrictEqual(result.skipped, ['a.png (more than one converter takes it)']);
  });

  test('a dropped folder is searched only as many files and levels deep as the bounds allow', async () => {
    folders = { '/mods/many': Array.from({ length: 5001 }, (_, at): [string, number] => [`${at}.png`, FILE]) };

    const many = await collectDroppedUris(['file:///mods/many'], [], NONE_LISTED, 'cursor');

    assert.strictEqual(many.added[0].files.length, 5000);
    assert.strictEqual(many.isCut, true);

    folders = {};
    for (let depth = 0, at = '/mods/deep'; depth <= 9; depth++, at += '/in') {
      folders[at] = [
        ['a.png', FILE],
        ['in', DIRECTORY],
      ];
    }

    const deep = await collectDroppedUris(['file:///mods/deep'], [], NONE_LISTED, 'cursor');

    assert.strictEqual(deep.added[0].files.length, 9);
    assert.strictEqual(deep.isCut, true);
  });
});
