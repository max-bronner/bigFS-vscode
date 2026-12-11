import * as assert from 'assert';
import path from 'path';
import { requireWithVscode } from './requireWithVscode';

class FakeUri {
  constructor(readonly path: string) {}
  get fsPath(): string {
    return this.path;
  }
  toString(): string {
    return `file:${this.path}`;
  }
}

const FILE = 1;
const DIRECTORY = 2;

const FILES = [
  '/mod/foo.apt',
  '/mod/foo.const',
  '/mod/foo_bar.apt',
  '/mod/foo_bar.const',
  '/mod/art/textures/apt_foo_1.tga',
  '/mod/art/textures/apt_foo_12.tga',
  '/mod/art/textures/apt_foo_bar_1.tga',
  '/mod/art/textures/apt_foo_bar_2.tga',
];

const fakeVscode = {
  FileType: { File: FILE, Directory: DIRECTORY },
  Uri: {
    joinPath: (base: FakeUri, ...parts: string[]) => new FakeUri(path.posix.join(base.path, ...parts)),
  },
  workspace: {
    fs: {
      readDirectory: async (folder: FakeUri): Promise<[string, number][]> => {
        const prefix = `${folder.path}/`;
        const names = new Map<string, number>();

        for (const file of FILES.filter((each) => each.startsWith(prefix))) {
          const [first, ...rest] = file.slice(prefix.length).split('/');

          names.set(first, rest.length ? DIRECTORY : FILE);
        }
        return [...names];
      },
    },
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { listMovieFiles } = requireWithVscode(
  fakeVscode,
  () => require('../../features/apt/aptMovieFiles') as typeof import('../../features/apt/aptMovieFiles'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

suite('APT movie files', () => {
  test("a movie's files leave out the textures of a movie whose name starts with its own", async () => {
    const files = await listMovieFiles(new FakeUri('/mod/foo.apt') as never);

    assert.deepStrictEqual(
      files.map(({ uri }) => uri.path),
      ['/mod/foo.apt', '/mod/foo.const', '/mod/art/textures/apt_foo_1.tga', '/mod/art/textures/apt_foo_12.tga'],
    );
    assert.deepStrictEqual(
      files.map(({ relative }) => relative('baz')),
      ['baz.apt', 'baz.const', 'art/textures/apt_baz_1.tga', 'art/textures/apt_baz_12.tga'],
    );
  });

  test("the longer name's own textures are still its own", async () => {
    const files = await listMovieFiles(new FakeUri('/mod/foo_bar.apt') as never);

    assert.deepStrictEqual(
      files.map(({ uri }) => path.posix.basename(uri.path)),
      ['foo_bar.apt', 'foo_bar.const', 'apt_foo_bar_1.tga', 'apt_foo_bar_2.tga'],
    );
  });
});
