import { unlink, writeFile } from 'fs/promises';
import path from 'path';
import { ConfigurationTarget, Uri, env, window, l10n } from 'vscode';
import type { ExtensionContext } from 'vscode';
import { describeError } from '../../core/errors';
import { findBlender } from '../../node/findBlender';
import { launchBlender } from '../../node/launchBlender';
import type { BlenderProgram } from '../../node/launchBlender';
import { RESEND_MARKER, watchBlenderExports } from '../../node/watchBlenderExports';
import type { BlenderExport } from '../../node/watchBlenderExports';
import { settings } from '../../platform/settings';
import type { Services } from '../../services/createServices';
import { startModelSession } from './startModelSession';
import type { ModelSessionOptions } from './startModelSession';

export interface EditInBlenderOptions extends ModelSessionOptions {
  blender?: BlenderProgram;
}

export interface BlenderEditSession {
  work: string;
  closed: Promise<void>;
}

export const resolveBlender = async (): Promise<BlenderProgram | undefined> => {
  const setting = settings.blenderPath.get();
  const found = await findBlender(setting);

  if (found) {
    return { command: found.path };
  }
  const answer = await window.showWarningMessage(
    l10n.t('{0} Edit in Blender needs Blender 4.2 or later; it uses only Blender\'s own glTF import and export.', setting.trim()
        ? l10n.t('Blender is not at {0}, where bigfs.modelBridge.blenderPath points.', setting)
        : l10n.t('Blender was not found on the PATH or in the folders it installs to.')),
    l10n.t('Set Blender Path…'),
    l10n.t('Get Blender'),
  );

  if (answer === l10n.t('Get Blender')) {
    await env.openExternal(Uri.parse('https://www.blender.org/download/'));
    return undefined;
  }
  if (answer !== l10n.t('Set Blender Path…')) {
    return undefined;
  }
  const [picked] =
    (await window.showOpenDialog({
      canSelectMany: false,
      openLabel: l10n.t('Use This Blender'),
      title: l10n.t('The Blender program'),
      filters: process.platform === 'win32' ? { Programs: ['exe'] } : undefined,
    })) ?? [];

  if (!picked) {
    return undefined;
  }
  await settings.blenderPath.update(picked.fsPath, ConfigurationTarget.Global);
  return { command: picked.fsPath };
};

export const editModelInBlender = async (
  context: ExtensionContext,
  services: Services,
  given: unknown,
  options: EditInBlenderOptions = {},
): Promise<BlenderEditSession | undefined> => {
  const started = await startModelSession(context, services, given, 'Blender', async () => options.blender ?? (await resolveBlender()), options);

  if (!started) {
    return undefined;
  }
  const { session, prepared: program } = started;
  const { work } = session;
  const script = Uri.joinPath(context.extensionUri, 'assets', 'modelBridge', 'blender_bridge.py').fsPath;
  const running = launchBlender(program, script, {
    work: work.work,
    glb: work.glb,
    sidecar: work.sidecarPath,
    mod: session.target.kind === 'folder' ? session.target.folder : session.target.archive,
    gamePath: work.files.find((file) => file.role === 'model')?.gamePath,
  });
  const handle = async (found: BlenderExport) => {
    if (found.error && !found.files.length) {
      void window.showErrorMessage(l10n.t('Blender: {0}', found.error.message));
      return;
    }
    for (const file of found.files.filter((name) => /\.(glb|gltf)$/i.test(name))) {
      const returned = path.join(work.out, file);
      const result = await session.receive(returned, { sequence: found.sequence, unchanged: found.unchanged });

      await unlink(returned).catch(() => undefined);
      if (result?.needsFullExport) {
        await writeFile(path.join(work.out, RESEND_MARKER), '').catch(() => undefined);
      }
    }
  };
  const watch = watchBlenderExports(work.out, handle);
  const closed = running.exited
    .then(
      async (code) => {
        await watch.check();
        await watch.check();
        watch.dispose();
        if (code) {
          services.log.warn(`Blender ended with ${code}:\n${running.readOutput()}`);
        }
      },
      (error: unknown) => {
        watch.dispose();
        void window.showErrorMessage(l10n.t('Blender could not be started: {0}', describeError(error)));
      },
    )
    .then(() => session.end());

  return { work: work.work, closed };
};
