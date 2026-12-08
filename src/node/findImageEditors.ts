import path from 'path';
import { compareVersionsNewestFirst, createProgramHost, readAppPath } from './programHost';
import type { ProgramHost } from './programHost';

export type ImageEditorId = 'photoshop' | 'gimp' | 'paintdotnet' | 'krita' | 'affinityPhoto';

export interface FoundImageEditor {
  id: ImageEditorId;
  name: string;
  path: string;
}

export const IMAGE_EDITOR_NAMES: Readonly<Record<ImageEditorId, string>> = {
  photoshop: 'Photoshop',
  gimp: 'GIMP',
  paintdotnet: 'Paint.NET',
  krita: 'Krita',
  affinityPhoto: 'Affinity Photo',
};

export const DDS_EDITORS: readonly ImageEditorId[] = ['photoshop', 'gimp', 'paintdotnet'];

const APP_PATHS: Readonly<Record<ImageEditorId, readonly string[]>> = {
  photoshop: ['Photoshop.exe'],
  gimp: ['gimp-3.exe', 'gimp-2.10.exe', 'gimp.exe'],
  paintdotnet: ['paintdotnet.exe'],
  krita: ['krita.exe'],
  affinityPhoto: ['Photo.exe'],
};

const listMatching = async (host: ProgramHost, folder: string, pattern: RegExp): Promise<string[]> =>
  (await host.list(folder)).filter((name) => pattern.test(name)).sort(compareVersionsNewestFirst);

const listWindowsCandidates = async (host: ProgramHost, id: ImageEditorId): Promise<string[]> => {
  const join = path.win32.join;
  const { env } = host;
  const bases = [...new Set([env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')])]
    .filter((base): base is string => !!base);
  const candidates: string[] = [];

  for (const base of bases) {
    if (id === 'photoshop') {
      const adobe = join(base, 'Adobe');

      candidates.push(...(await listMatching(host, adobe, /^adobe photoshop/i)).map((name) => join(adobe, name, 'Photoshop.exe')));
    } else if (id === 'gimp') {
      for (const folder of await listMatching(host, base, /^gimp/i)) {
        const bin = join(base, folder, 'bin');

        candidates.push(...(await listMatching(host, bin, /^gimp(-\d+(\.\d+)*)?\.exe$/i)).map((name) => join(bin, name)));
      }
    } else if (id === 'paintdotnet') {
      candidates.push(join(base, 'paint.net', 'paintdotnet.exe'));
    } else if (id === 'krita') {
      candidates.push(join(base, 'Krita (x64)', 'bin', 'krita.exe'), join(base, 'Krita', 'bin', 'krita.exe'));
    } else {
      candidates.push(join(base, 'Affinity', 'Photo 2', 'Photo.exe'), join(base, 'Affinity', 'Affinity Photo', 'Photo.exe'), join(base, 'Affinity', 'Photo', 'Photo.exe'));
    }
  }
  return candidates;
};

const listMacCandidates = async (host: ProgramHost, id: ImageEditorId): Promise<string[]> => {
  const applications = ['/Applications', path.posix.join(host.home, 'Applications')];
  const candidates: string[] = [];

  for (const folder of applications) {
    if (id === 'photoshop') {
      candidates.push(
        ...(await listMatching(host, folder, /^adobe photoshop/i)).map((name) => path.posix.join(folder, name, `${name}.app`, 'Contents', 'MacOS', name)),
      );
    } else if (id === 'gimp') {
      candidates.push(...(await listMatching(host, folder, /^gimp.*\.app$/i)).map((name) => path.posix.join(folder, name, 'Contents', 'MacOS', 'gimp')));
    } else if (id === 'krita') {
      candidates.push(path.posix.join(folder, 'krita.app', 'Contents', 'MacOS', 'krita'));
    } else if (id === 'affinityPhoto') {
      candidates.push(
        path.posix.join(folder, 'Affinity Photo 2.app', 'Contents', 'MacOS', 'Affinity Photo 2'),
        path.posix.join(folder, 'Affinity Photo.app', 'Contents', 'MacOS', 'Affinity Photo'),
      );
    }
  }
  return candidates;
};

const LINUX_CANDIDATES: Partial<Record<ImageEditorId, readonly string[]>> = {
  gimp: ['/usr/bin/gimp', '/usr/local/bin/gimp', '/var/lib/flatpak/exports/bin/org.gimp.GIMP', '/snap/bin/gimp'],
  krita: ['/usr/bin/krita', '/usr/local/bin/krita', '/var/lib/flatpak/exports/bin/org.kde.krita', '/snap/bin/krita'],
};

const findImageEditor = async (host: ProgramHost, id: ImageEditorId): Promise<string | undefined> => {
  const candidates =
    host.platform === 'win32'
      ? await listWindowsCandidates(host, id)
      : host.platform === 'darwin'
        ? await listMacCandidates(host, id)
        : [...(LINUX_CANDIDATES[id] ?? [])];

  for (const candidate of candidates) {
    if (await host.exists(candidate)) {
      return candidate;
    }
  }
  if (host.platform !== 'win32') {
    return undefined;
  }
  for (const name of APP_PATHS[id]) {
    const found = readAppPath((await host.queryRegistry(`HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${name}`)) ?? '');

    if (found && (await host.exists(found))) {
      return found;
    }
  }
  return undefined;
};

export const findImageEditors = async (host: ProgramHost = createProgramHost()): Promise<FoundImageEditor[]> => {
  const ids = Object.keys(IMAGE_EDITOR_NAMES) as ImageEditorId[];
  const found = await Promise.all(ids.map((id) => findImageEditor(host, id)));

  return ids.flatMap((id, index) => (found[index] ? [{ id, name: IMAGE_EDITOR_NAMES[id], path: found[index] }] : []));
};
