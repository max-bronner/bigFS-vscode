import type * as vscode from 'vscode';
import type { EntryLocator } from './entryLocator';
import { findParticleDefinitions } from '../formats/particles/particleDefinitions';
import { readFxList, readParticleDef, findStartedNames } from '../formats/particles/particleIni';
import type { FxListDef } from '../formats/particles/particleIni';
import type { IniDefinition } from '../formats/particles/particleDefinitions';
import type { ParticleDef } from '../formats/particles/particleDef';
import { encodePng } from '../node/png';
import { decodeTexture } from '../formats/texture/textureTools';
import type { SageIniIndex } from './ini/sageIniIndex';
import { readWorkspaceText } from './ini/workspaceText';
import { l10n } from '../core/l10n';

const MAX_REFERENCES = 64;

export interface EffectSet {
  systems: Record<string, ParticleDef>;
  fxLists: Record<string, FxListDef>;
  textures: Record<string, string | null>;
  notes: string[];
}

export type LocalDefinitions = string | ((keyword: string, name: string) => IniDefinition | undefined);

export class EffectLibrary {
  private readonly textures = new Map<string, Promise<string | null>>();
  private texturesRevision: number | undefined;

  public constructor(
    private readonly index: SageIniIndex,
    private readonly locator: EntryLocator | undefined,
    private readonly near: vscode.Uri,
    private readonly read: (uri: vscode.Uri) => Promise<string> = readWorkspaceText,
    private readonly findInFile?: (uri: vscode.Uri, keyword: string, name: string) => Promise<IniDefinition | undefined>,
  ) {}

  public async lookUp(
    name: string,
    keywords: string[],
    localText: LocalDefinitions = '',
    parsed = new Map<string, IniDefinition[]>(),
  ): Promise<IniDefinition | undefined> {
    const matches = (keyword: string) => (definition: IniDefinition) =>
      definition.name.toLowerCase() === name.toLowerCase() &&
      definition.keyword === keyword;
    const parseOnce = (key: string, read: () => string | Promise<string>) =>
      parsed.has(key)
        ? parsed.get(key)!
        : Promise.resolve(read()).then((text) => {
            const definitions = findParticleDefinitions(text);

            parsed.set(key, definitions);
            return definitions;
          });
    const localDefinitions = typeof localText === 'string' ? await parseOnce('', () => localText) : undefined;

    for (const keyword of keywords) {
      const local = localDefinitions ? localDefinitions.find(matches(keyword)) : (localText as Exclude<LocalDefinitions, string>)(keyword, name);

      if (local) {
        return local;
      }
    }
    for (const keyword of keywords) {
      for (const place of this.index.findDefinitions(keyword, name, this.near)) {
        const found = this.findInFile
          ? await this.findInFile(place.uri, keyword, name)
          : (await parseOnce(place.uri.toString(), () => this.read(place.uri))).find(matches(keyword));

        if (found) {
          return found;
        }
      }
    }
    return undefined;
  }

  public async collect(
    roots: (ParticleDef | FxListDef)[],
    names: { name: string; list: boolean }[],
    localText: LocalDefinitions = '',
    limit = MAX_REFERENCES,
  ): Promise<EffectSet> {
    await this.index.whenReady();

    const systems: Record<string, ParticleDef> = {};
    const fxLists: Record<string, FxListDef> = {};
    const notes = new Set<string>();
    const queue = [...names];
    const parsed = new Map<string, IniDefinition[]>();
    const visit = (def: ParticleDef | FxListDef) => {
      const { systems: reached, fxLists: lists } = findStartedNames(def);

      reached.forEach((name) => queue.push({ name, list: false }));
      lists.forEach((name) => queue.push({ name, list: true }));
    };

    for (const root of roots) {
      if ('nuggets' in root) {
        fxLists[root.name.toLowerCase()] = root;
      } else {
        systems[root.name.toLowerCase()] = root;
      }
      visit(root);
    }

    for (let count = 0; queue.length && count < limit; count++) {
      const next = queue.shift()!;
      const table = next.list ? fxLists : systems;

      if (table[next.name.toLowerCase()]) {
        continue;
      }

      const found = await this.lookUp(
        next.name,
        next.list ? ['FXList'] : ['FXParticleSystem', 'ParticleSystem'],
        localText,
        parsed,
      );

      if (!found) {
        notes.add(
          l10n.t('{0} {1} was not found', next.list ? l10n.t('FX list') : l10n.t('Particle system'), next.name),
        );
        continue;
      }

      const def = next.list ? readFxList(found) : readParticleDef(found);

      table[next.name.toLowerCase()] = def as ParticleDef & FxListDef;
      visit(def);
    }

    for (const list of Object.values(fxLists)) {
      const listed = [
        ...new Set(
          list.effects
            .filter((effect) => !effect.approximation && !effect.fxList)
            .map((effect) => effect.slot),
        ),
      ];

      if (listed.length) {
        notes.add(
          l10n.t(
            "{0}: {1} only listed on the timeline; ParticleSystem and Sound nuggets play, FXListAtBonePos plays its list's particle systems, LightPulse, ViewShake and TerrainScorch are approximated",
            list.name,
            listed.join(', '),
          ),
        );
      }
    }

    const textures: Record<string, string | null> = {};

    for (const def of Object.values(systems)) {
      if (def.type === 'DRAWABLE') {
        notes.add(
          l10n.t('{0} draws the model {1}; shown as markers', def.name, def.particleName ?? '?'),
        );
        continue;
      }
      if (def.type === 'STREAK') {
        notes.add(l10n.t('{0} is a streak; shown as sprites', def.name));
      }
      if (def.volume.type === 'unread') {
        notes.add(
          l10n.t('{0}: {1} emits from its centre here', def.name, def.volume.module),
        );
      }
      if (def.particleName) {
        const texture = await this.getTexture(def.particleName);

        textures[def.particleName.toLowerCase()] = texture;
        if (!texture) {
          notes.add(
            l10n.t('Texture {0} was not found; a soft dot stands in', def.particleName),
          );
        }
      }
    }
    return { systems, fxLists, textures, notes: [...notes] };
  }

  public forgetTextures(): void {
    this.textures.clear();
  }

  public getTexture(name: string): Promise<string | null> {
    if (this.locator && this.locator.revision !== this.texturesRevision) {
      this.texturesRevision = this.locator.revision;
      this.textures.clear();
    }

    const key = name.toLowerCase();
    let entry = this.textures.get(key);

    if (!entry) {
      entry = (async () => {
        if (!this.locator) {
          return null;
        }
        for (const candidate of [name.replace(/\.[^.]*$/, '.dds'), name]) {
          const bytes = await this.locator.read(candidate, this.near);

          if (bytes) {
            const image = decodeTexture(candidate, bytes).levels[0];

            return `data:image/png;base64,${Buffer.from(encodePng(image)).toString('base64')}`;
          }
        }
        return null;
      })().catch(() => null);
      this.textures.set(key, entry);
    }
    return entry;
  }
}
