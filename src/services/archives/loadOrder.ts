import type { Uri } from 'vscode';
import { SCHEME } from '../../constants';
import { compareLoadPositions } from '../../game/install/gameView';
import type { LoadPosition } from '../../game/install/gameView';
import {
  buildStacks,
  findModdingLayer,
  isInsideSource,
  orderLayers,
} from '../../game/install/installLayers';
import type { GameId } from '../../game/install/installLayers';
import type { Archive } from './archive';
import type { ArchiveSource } from './archiveSource';
import { parseNodeUri } from './nodeAddress';
import { l10n } from '../../core/l10n';

export interface LoadOrderHost {
  getSources(): readonly ArchiveSource[];
  getArchivesOf(sourceId: string): readonly Archive[];
  getModdingGame?(): GameId | undefined;
}

interface FileOrigin {
  source: ArchiveSource;
  archive?: string;
  gamePath: string;
}

interface BuiltStacks {
  sources: readonly ArchiveSource[];
  bySource: Map<string, ArchiveSource[]>;
  fallback: ArchiveSource[];
}

export class LoadOrder {
  private built?: BuiltStacks;
  private readonly origins = new Map<string, FileOrigin | null>();

  public constructor(private readonly host: LoadOrderHost) {}

  private getBuilt(): BuiltStacks {
    const sources = this.host.getSources();

    if (this.built?.sources !== sources) {
      const moddingGame = this.host.getModdingGame?.();
      const stacks = buildStacks(sources, moddingGame);
      const top = (moddingGame && findModdingLayer(sources, moddingGame)) ?? orderLayers(sources)[0];

      this.origins.clear();
      this.built = {
        sources,
        bySource: new Map(
          [...stacks].map(([source, stack]) => [source.id, stack]),
        ),
        fallback: top ? (stacks.get(top) ?? []) : [],
      };
    }
    return this.built;
  }

  public getStack(uri?: Uri): readonly ArchiveSource[] {
    const built = this.getBuilt();
    const source = uri && this.findOrigin(uri)?.source;

    return (source && built.bySource.get(source.id)) ?? built.fallback;
  }

  public getStackKey(uri?: Uri): string {
    return this.getStack(uri)[0]?.id ?? '';
  }

  public findSource(uri: Uri): ArchiveSource | undefined {
    return this.findOrigin(uri)?.source;
  }

  public getGamePath(uri: Uri): string | undefined {
    return this.findOrigin(uri)?.gamePath || undefined;
  }

  public describeOrigin(uri: Uri): string | undefined {
    const origin = this.findOrigin(uri);

    return (
      origin &&
      (origin.archive ? `${origin.source.label} › ${origin.archive}` : l10n.t('{0} (loose)', origin.source.label))
    );
  }

  private findOrigin(uri: Uri): FileOrigin | undefined {
    const { sources } = this.getBuilt();
    const key = `${uri.scheme}:${uri.path.toLowerCase()}`;
    const held = this.origins.get(key);

    if (held !== undefined) {
      return held ?? undefined;
    }

    let origin: FileOrigin | undefined;

    if (uri.scheme === SCHEME) {
      const id = uri.path.split('/')[1]?.toLowerCase();
      const source = sources.find((each) => each.id.toLowerCase() === id);
      const resolved = source && parseNodeUri(uri, this.host.getArchivesOf(source.id));

      origin = source && {
        source,
        archive: resolved?.archive.pathInSource ?? '',
        gamePath: resolved?.entryPath.toLowerCase() ?? '',
      };
    } else if (uri.scheme === 'file') {
      const source = sources
        .filter((each) => isInsideSource(uri.fsPath, each.baseUri.fsPath))
        .sort((a, b) => b.baseUri.fsPath.length - a.baseUri.fsPath.length)[0];

      origin = source && {
        source,
        gamePath: uri.fsPath
          .slice(source.baseUri.fsPath.length)
          .replace(/\\/g, '/')
          .replace(/^\/+/, '')
          .toLowerCase(),
      };
    }

    this.origins.set(key, origin ?? null);

    return origin;
  }

  public findPosition(
    uri: Uri,
    stack: readonly ArchiveSource[],
  ): LoadPosition | undefined {
    const origin = this.findOrigin(uri);

    if (!origin) {
      return stack === this.getBuilt().fallback ? { layer: -1 } : undefined;
    }

    const layer = stack.indexOf(origin.source);

    return layer < 0 ? undefined : { layer, archive: origin.archive };
  }

  public orderPlaces<T extends { uri: Uri }>(
    places: readonly T[],
    from?: Uri,
  ): T[] {
    if (from) {
      const stack = this.getStack(from);

      if (places.length === 1) {
        return this.findPosition(places[0].uri, stack) ? [places[0]] : [];
      }
      return places
        .map((place) => ({ place, position: this.findPosition(place.uri, stack) }))
        .filter((each): each is { place: T; position: LoadPosition } => !!each.position)
        .sort((a, b) => compareLoadPositions(a.position, b.position))
        .map(({ place }) => place);
    }

    if (places.length < 2) {
      return [...places];
    }

    const { fallback, sources } = this.getBuilt();
    const positionOf = (uri: Uri): LoadPosition => {
      const inFallback = this.findPosition(uri, fallback);

      if (inFallback) {
        return inFallback;
      }

      const origin = this.findOrigin(uri);

      return {
        layer: fallback.length + (origin ? sources.indexOf(origin.source) : sources.length),
        archive: origin?.archive,
      };
    };

    return places
      .map((place) => ({ place, position: positionOf(place.uri) }))
      .sort((a, b) => compareLoadPositions(a.position, b.position))
      .map(({ place }) => place);
  }
}
