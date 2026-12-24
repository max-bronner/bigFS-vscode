import * as vscode from 'vscode';
import { createDecodeBudget, decodeBlock } from '../../formats/apt/aptBytecode';
import type { AptInstruction } from '../../formats/apt/aptBytecode';
import { createSerialQueue } from '../../core/createSerialQueue';
import type { ToolBox } from '../../core/toolRegistry';
import { decodeTgaTool } from '../../formats/texture/textureTools';
import type { EntryLocator } from '../../services/entryLocator';
import {
  parseAptMovie,
  parseConst,
  parseSpriteFrames,
} from '../../formats/apt/aptMovie';
import type { AptMovie, ConstFile, Frame } from '../../formats/apt/aptMovie';
import { AptImage } from '../../formats/apt/writer/aptImage';
import { changeConstItem } from '../../formats/apt/writer/changeConstItem';
import type { ConstItemChange } from '../../formats/apt/writer/aptEdit';
import { appendConstItems, decompileBlock } from '../../formats/apt/aptScript';
import { readHitMeshes } from '../../formats/apt/aptHitMesh';
import { findBeside } from './aptAccess';
import {
  getTexturePath,
  parseDat,
  parseRu,
} from '../../formats/apt/aptGeometry';
import { addPictureShape, addTexture, setShapeGeometry } from '../../formats/apt/aptAssets';
import type { DatLocation, RuRun, TextureBox } from '../../formats/apt/aptGeometry';
import { readCodeBehaviour } from '../../formats/apt/aptBehaviour';
import type { Behaviour } from '../../formats/apt/aptBehaviour';
import type { PageMovie, TexturePixels } from '../../webview/apt/protocol';
import { toMovieKey } from './aptLibrary';
import { decodeWindows1252 } from '../../core/windows1252';
import { describeError } from '../../core/errors';
import { packSnapshot, pathsToRevert, unpackSnapshot } from './aptSnapshot';
import type { AptSnapshot, PendingExport } from './aptSnapshot';

export interface BuiltMovie {
  movie: PageMovie;
  textures: Record<string, TexturePixels>;
  summary: string;
}

export const listActionBlocks = (
  movie: AptMovie,
  spriteFrames: Record<number, Frame[]>,
): number[] => {
  const blocks = new Set<number>();

  for (const frames of [movie.frames, ...Object.values(spriteFrames)]) {
    for (const frame of frames) {
      for (const item of frame.items) {
        if (item.type === 'action' || item.type === 'initAction') {
          blocks.add(item.block);
        } else if (item.type === 'placeObject') {
          item.clipActions?.forEach((clip) => blocks.add(clip.block));
        }
      }
    }
  }
  for (const character of movie.characters) {
    if (character.type === 'button') {
      character.actions.forEach((action) => blocks.add(action.block));
    }
  }
  return [...blocks];
};

const unlessRemoved = (bytes: Uint8Array): Uint8Array | undefined =>
  bytes.length ? bytes : undefined;

const readFileIfPresent = async (uri: vscode.Uri): Promise<Uint8Array | undefined> => {
  try {
    return await vscode.workspace.fs.readFile(uri);
  } catch {
    return undefined;
  }
};

const readOwnFile = async (
  aptUri: vscode.Uri,
  relative: string,
): Promise<Uint8Array | undefined> => {
  const exact = await readFileIfPresent(
    vscode.Uri.joinPath(vscode.Uri.joinPath(aptUri, '..'), relative),
  );

  if (exact) {
    return exact;
  }

  const found = await findBeside(aptUri, relative, vscode.FileType.File);

  return found ? readFileIfPresent(found) : undefined;
};

export class AptDocument implements vscode.CustomDocument {
  public image: AptImage;

  public version = 0;

  public readonly queue = createSerialQueue();

  public files = new Map<string, Uint8Array>();

  public pendingExports: readonly PendingExport[] = [];

  private constBytes: Uint8Array;
  private savedConst: Uint8Array;

  private touchedBySave = new Set<string>();
  private parsedConst: ConstFile;

  private readonly read: (relative: string) => Promise<Uint8Array | undefined>;
  private readonly readOriginal: (relative: string) => Promise<Uint8Array | undefined>;
  private readonly cache = new Map<string, Promise<Uint8Array | undefined>>();
  private readonly textures = new Map<
    string,
    { bytes: Uint8Array | undefined; texture: TexturePixels | undefined }
  >();

  private constructor(
    public readonly uri: vscode.Uri,
    apt: Uint8Array,
    constBytes: Uint8Array,
    public readonly name: string,
    locator: EntryLocator,
    private readonly tools: ToolBox,
  ) {
    this.image = new AptImage(apt);
    this.constBytes = constBytes;
    this.savedConst = constBytes;
    this.parsedConst = parseConst(constBytes);
    this.readOriginal = (relative) =>
      this.readCached(
        relative,
        async () =>
          (await readOwnFile(uri, relative)) ??
          (/_geometry\//i.test(relative)
            ? await locator.readGamePath(relative, uri)
            : await locator.read(
                relative.slice(relative.lastIndexOf('/') + 1),
                uri,
              )),
      );
    this.read = (relative) =>
      this.files.has(relative)
        ? Promise.resolve(unlessRemoved(this.files.get(relative)!))
        : this.readOriginal(relative);
  }

  public static async open(
    uri: vscode.Uri,
    locator: EntryLocator,
    tools: ToolBox,
  ): Promise<AptDocument> {
    const name = uri.path
      .slice(uri.path.lastIndexOf('/') + 1)
      .replace(/\.apt$/i, '');
    const apt = await vscode.workspace.fs.readFile(uri);
    const constBytes =
      (await readOwnFile(uri, `${name}.const`)) ??
      (await locator.read(`${name}.const`, uri));

    if (!constBytes) {
      throw new Error(vscode.l10n.t('{0}.const is not beside the movie', name));
    }

    return new AptDocument(uri, apt, constBytes, name, locator, tools);
  }

  public get constFile(): ConstFile {
    return this.parsedConst;
  }

  public get editedFiles(): Map<string, Uint8Array> {
    return new Map([...this.files, [`${this.name}.const`, this.constBytes]]);
  }

  public changeConstItem(change: ConstItemChange): void {
    this.constBytes = changeConstItem(this.constBytes, change);
    this.parsedConst = parseConst(this.constBytes);
  }

  public addConstItems(items: ConstFile['items']): void {
    if (items.length) {
      this.constBytes = appendConstItems(this.constBytes, items);
      this.parsedConst = parseConst(this.constBytes);
    }
  }

  public backup(): Uint8Array {
    return packSnapshot(this.snapshot());
  }

  public restoreBackup(bytes: Uint8Array): void {
    this.restore(unpackSnapshot(bytes));
  }

  public dispose(): void {
    this.cache.clear();
  }

  private readCached(
    key: string,
    load: () => Promise<Uint8Array | undefined>,
  ): Promise<Uint8Array | undefined> {
    let entry = this.cache.get(key);

    if (!entry) {
      entry = load();
      this.cache.set(key, entry);
    }

    return entry;
  }

  public readScriptTexts(): { block: number; text: string }[] {
    const apt = this.image.bytes;
    const movie = parseAptMovie(apt, this.constFile.movieOffset);
    const spriteFrames = Object.fromEntries(
      movie.characters.flatMap((character) =>
        character.type === 'sprite' ? [[character.id, parseSpriteFrames(apt, character)]] : [],
      ),
    );

    return listActionBlocks(movie, spriteFrames).flatMap((block) => {
      try {
        return [{ block, text: decompileBlock(apt, block, this.constFile.items).text }];
      } catch {
        return [];
      }
    });
  }

  public readBeside(relative: string): Promise<Uint8Array | undefined> {
    return this.read(relative);
  }

  public snapshot(): AptSnapshot {
    return {
      apt: this.image.bytes,
      constBytes: this.constBytes,
      files: new Map(this.files),
      pendingExports: this.pendingExports,
    };
  }

  public restore(snapshot: AptSnapshot): void {
    this.version++;
    this.image = new AptImage(snapshot.apt);
    this.constBytes = snapshot.constBytes;
    this.parsedConst = parseConst(snapshot.constBytes);
    this.files = new Map(snapshot.files);
    this.pendingExports = snapshot.pendingExports ?? this.pendingExports;
  }

  public revertTo(fresh: AptDocument): void {
    this.restore(fresh.snapshot());
    this.savedConst = this.constBytes;
    this.touchedBySave.clear();
    this.cache.clear();
  }

  private async loadTexture(path: string, problems: string[]) {
    const bytes = await this.read(path);
    const decoded = this.textures.get(path);

    if (!decoded || decoded.bytes !== bytes) {
      let texture: TexturePixels | undefined;

      if (bytes) {
        try {
          texture = (await this.tools.use(decodeTgaTool)(bytes)).levels[0];
        } catch (error) {
          problems.push(
            `${path}: ${describeError(error)}`,
          );
        }
      }

      this.textures.set(path, { bytes, texture });
    }

    const texture = this.textures.get(path)?.texture;

    if (!texture) {
      problems.push(vscode.l10n.t('texture {0}', path));
    }

    return texture;
  }

  public async build(): Promise<BuiltMovie> {
    const apt = this.image.bytes;
    const movie = parseAptMovie(apt, this.constFile.movieOffset);
    const datBytes = await this.read(`${this.name}.dat`);
    const dat = datBytes ? parseDat(decodeWindows1252(datBytes)) : new Map();
    const spriteFrames: Record<number, Frame[]> = {};

    const shapes: Record<number, RuRun[]> = {};
    const imageTextures: Record<number, string> = {};
    const imageLocations: Record<number, DatLocation> = {};
    const problems: string[] = [];

    await Promise.all(
      movie.characters.map(async (character) => {
        try {
          if (character.type === 'sprite') {
            spriteFrames[character.id] = parseSpriteFrames(apt, character);
          } else if (character.type === 'shape') {
            const ru = await this.read(
              `${this.name}_geometry/${character.geometry}.ru`,
            );

            shapes[character.id] = ru ? parseRu(decodeWindows1252(ru)) : [];

            if (!ru) {
              problems.push(vscode.l10n.t('geometry of shape #{0}', character.id));
            }
          } else if (character.type === 'image') {
            const location = dat.get(character.texture);

            if (location) {
              imageLocations[character.id] = location;
              imageTextures[character.id] = getTexturePath(
                this.name,
                character.texture,
                location,
              );
            }
          }
        } catch (error) {
          problems.push(
            `#${character.id}: ${describeError(error)}`,
          );
        }
      }),
    );

    const textures: Record<string, TexturePixels> = {};
    const textureKey = (path: string) => `${toMovieKey(this.name)}/${path}`;

    const loadedTextures = await Promise.all(
      [...new Set(Object.values(imageTextures))].map(async (path) => {
        const missing: string[] = [];
        const texture = await this.loadTexture(path, missing);

        return { path, texture, missing };
      }),
    );

    for (const { path, texture, missing } of loadedTextures) {
      problems.push(...missing);
      if (texture) {
        textures[textureKey(path)] = texture;
      }
    }
    for (const id of Object.keys(imageTextures)) {
      imageTextures[Number(id)] = textureKey(imageTextures[Number(id)]);
    }

    const counts = new Map<string, number>();

    movie.characters.forEach((character) =>
      counts.set(character.type, (counts.get(character.type) ?? 0) + 1),
    );

    const summary = [
      `${movie.record.screenWidth}×${movie.record.screenHeight}`,
      vscode.l10n.t('{0} characters ({1})', movie.characters.length, [...counts].map(([type, count]) => `${count} ${type}`).join(', ')),
      vscode.l10n.t('{0} imports, {1} exports', movie.imports.length, movie.exports.length),
      problems.length
        ? vscode.l10n.t('not found: {0}{1}', problems.slice(0, 6).join('; '), problems.length > 6 ? '…' : '')
        : '',
    ]
      .filter(Boolean)
      .join(' · ');

    return {
      summary,
      movie: {
        ...movie,
        name: this.name,
        spriteFrames,
        ...this.decodeActionBlocks(apt, movie, spriteFrames),
        consts: this.constFile.items.map((item) => item.value),
        shapes,
        hitMeshes: readHitMeshes(apt, movie.characters),
        imageTextures,
        imageLocations,
      },
      textures,
    };
  }

  private decodeActionBlocks(
    apt: Uint8Array,
    movie: AptMovie,
    spriteFrames: Record<number, Frame[]>,
  ): {
    code: Record<number, AptInstruction[]>;
    behaviours: Record<number, Behaviour>;
  } {
    const code: Record<number, AptInstruction[]> = {};
    const behaviours: Record<number, Behaviour> = {};
    const budget = createDecodeBudget(apt);

    for (const block of listActionBlocks(movie, spriteFrames)) {
      try {
        code[block] = decodeBlock(apt, block, budget);
        behaviours[block] = readCodeBehaviour(
          code[block],
          this.constFile.items,
        );
      } catch {
        behaviours[block] = { commands: [], skipped: 1, conditional: false };
      }
    }
    return { code, behaviours };
  }

  public setGeometry(shape: number, runs: RuRun[]): void {
    for (const [path, bytes] of setShapeGeometry(
      this.image,
      this.constFile.movieOffset,
      this.name,
      shape,
      runs,
    )) {
      this.files.set(path, bytes);
    }
  }

  public async addTexture(
    width: number,
    height: number,
    pixels: Uint8Array,
  ): Promise<number> {
    const dat = await this.read(`${this.name}.dat`);
    const { id, files } = addTexture(
      this.image,
      this.constFile.movieOffset,
      this.name,
      dat ? decodeWindows1252(dat) : '',
      { width, height, pixels },
    );

    files.forEach((bytes, path) => this.files.set(path, bytes));
    return id;
  }

  public addPictureShape(picture: number, box: TextureBox): number {
    const { id, files } = addPictureShape(this.image, this.constFile.movieOffset, this.name, picture, box);

    files.forEach((bytes, path) => this.files.set(path, bytes));
    return id;
  }

  public save(target: vscode.Uri = this.uri): Promise<void> {
    return this.queue(() => this.write(target));
  }

  private async write(target: vscode.Uri): Promise<void> {
    const folder = vscode.Uri.joinPath(target, '..');
    const inPlace = target.toString() === this.uri.toString();

    await vscode.workspace.fs.writeFile(target, this.image.bytes);

    if (!inPlace || this.constBytes !== this.savedConst) {
      const stem = target.path
        .slice(target.path.lastIndexOf('/') + 1)
        .replace(/\.apt$/i, '');

      await vscode.workspace.fs.writeFile(
        vscode.Uri.joinPath(folder, `${stem}.const`),
        this.constBytes,
      );
    }

    const remove = (relative: string): Promise<void> =>
      Promise.resolve(
        vscode.workspace.fs.delete(vscode.Uri.joinPath(folder, relative)),
      ).catch(() => undefined);

    if (inPlace) {
      for (const relative of pathsToRevert(this.touchedBySave, this.files)) {
        const original = await this.readOriginal(relative);

        if (original?.length) {
          await vscode.workspace.fs.writeFile(
            vscode.Uri.joinPath(folder, relative),
            original,
          );
        } else {
          await remove(relative);
        }
      }
    }

    for (const [relative, bytes] of this.files) {
      if (inPlace) {
        await this.readOriginal(relative);
      }
      if (!bytes.length) {
        await remove(relative);
        continue;
      }
      await vscode.workspace.fs.writeFile(
        vscode.Uri.joinPath(folder, relative),
        bytes,
      );
    }

    if (inPlace) {
      this.savedConst = this.constBytes;
      this.touchedBySave = new Set(this.files.keys());
    }
  }
}
