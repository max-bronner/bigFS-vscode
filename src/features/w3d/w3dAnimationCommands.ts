import * as vscode from 'vscode';
import { EASINGS } from '../../core/expression';
import { parseW3dAnimations } from '../../formats/w3d/w3dAnimation';
import type { W3dAnimation } from '../../formats/w3d/w3dAnimation';
import type { ArchiveModel } from '../../services/archives/archiveModel';
import { toUri } from '../../services/archives/commandTarget';
import {
  MAX_NAME,
  easeAnimation,
  describeFrameRateProblem,
  setAnimationFrameRate,
  retimeAnimation,
  reverseAnimation,
  trimAnimation,
  writeW3dAnimation,
} from '../../formats/w3d/w3dAnimationEdit';
import { registerCommand } from '../../platform/commands';

export type AnimationEdit =
  | { op: 'retime'; frames: number }
  | { op: 'reverse' }
  | { op: 'ease'; easing: string }
  | { op: 'trim'; from: number; to: number }
  | { op: 'rate'; frameRate: number };

export const applyAnimationEdit = (
  animation: W3dAnimation,
  edit: AnimationEdit,
): W3dAnimation => {
  switch (edit.op) {
    case 'retime':
      return retimeAnimation(animation, edit.frames);
    case 'reverse':
      return reverseAnimation(animation);
    case 'ease':
      return easeAnimation(animation, edit.easing);
    case 'trim':
      return trimAnimation(animation, edit.from, edit.to);
    case 'rate':
      return setAnimationFrameRate(animation, edit.frameRate);
  }
};

const resolveTargetUri = (target: unknown): vscode.Uri | undefined =>
  toUri(target) ?? vscode.window.activeTextEditor?.document.uri;

const askNumber = async (prompt: string, value: number) => {
  const answer = await vscode.window.showInputBox({
    prompt,
    value: String(value),
    validateInput: (text) =>
      Number.isFinite(Number(text)) && Number(text) >= 0
        ? undefined
        : vscode.l10n.t('A number'),
  });

  return answer === undefined ? undefined : Number(answer);
};

const askEdit = async (
  animation: W3dAnimation,
): Promise<AnimationEdit | undefined> => {
  const choice = await vscode.window.showQuickPick(
    [
      {
        label: vscode.l10n.t('Retime'),
        detail: vscode.l10n.t('Stretch or squeeze its {0} frames to another length', animation.frameCount),
        op: 'retime',
      },
      { label: vscode.l10n.t('Reverse'), detail: vscode.l10n.t('Play it backwards'), op: 'reverse' },
      {
        label: vscode.l10n.t('Ease'),
        detail: vscode.l10n.t('Play its frames along an easing curve: slow in, slow out, …'),
        op: 'ease',
      },
      { label: vscode.l10n.t('Trim'), detail: vscode.l10n.t('Keep a range of its frames'), op: 'trim' },
      {
        label: vscode.l10n.t('Frame rate'),
        detail: vscode.l10n.t('Play it at another rate than {0} a second', animation.frameRate),
        op: 'rate',
      },
    ] as const,
    { title: vscode.l10n.t('Edit {0}', animation.name) },
  );

  switch (choice?.op) {
    case 'retime': {
      const frames = await askNumber(vscode.l10n.t('Frames'), animation.frameCount);

      return frames === undefined
        ? undefined
        : { op: 'retime', frames: Math.round(frames) };
    }
    case 'reverse':
      return { op: 'reverse' };
    case 'ease': {
      const easing = await vscode.window.showQuickPick(Object.keys(EASINGS), {
        title: vscode.l10n.t('Easing'),
      });

      return easing ? { op: 'ease', easing } : undefined;
    }
    case 'trim': {
      const from = await askNumber(vscode.l10n.t('First frame to keep'), 0);
      const to =
        from === undefined
          ? undefined
          : await askNumber(vscode.l10n.t('Last frame to keep'), animation.frameCount - 1);

      return from === undefined || to === undefined
        ? undefined
        : { op: 'trim', from: Math.round(from), to: Math.round(to) };
    }
    case 'rate': {
      const answer = await vscode.window.showInputBox({
        prompt: vscode.l10n.t('Frames a second'),
        value: String(animation.frameRate),
        validateInput: (text) =>
          text.trim() === '' ? vscode.l10n.t('A number') : describeFrameRateProblem(Number(text)),
      });

      return answer === undefined
        ? undefined
        : { op: 'rate', frameRate: Number(answer) };
    }
    default:
      return undefined;
  }
};

export const registerW3dAnimationCommands = (
  archives: ArchiveModel,
): vscode.Disposable =>
  registerCommand(
    'bigfs.editW3dAnimation',
    async (target?: unknown, edit?: AnimationEdit, name?: string) => {
      const uri = resolveTargetUri(target);

      if (!uri || !/\.w3d$/i.test(uri.path)) {
        void vscode.window.showInformationMessage(vscode.l10n.t('Pick a .w3d file'));
        return undefined;
      }
      try {
        const animations = parseW3dAnimations(
          await vscode.workspace.fs.readFile(uri),
        );
        const animation =
          animations.length > 1 && !edit
            ? (
                await vscode.window.showQuickPick(
                  animations.map((each) => ({ label: each.name, each })),
                  { title: vscode.l10n.t('Which animation?') },
                )
              )?.each
            : animations[0];

        if (!animation) {
          if (!animations.length) {
            void vscode.window.showInformationMessage(
              vscode.l10n.t('{0} holds no animation', uri.path.slice(uri.path.lastIndexOf('/') + 1)),
            );
          }
          return undefined;
        }

        const change = edit ?? (await askEdit(animation));

        if (!change) {
          return undefined;
        }

        const newName =
          name ??
          (await vscode.window.showInputBox({
            prompt: vscode.l10n.t('Name of the new animation; INI files name it {0}.<name>', animation.hierarchyName),
            value: `${animation.name}`.slice(0, MAX_NAME - 2) + '_E',
            validateInput: (value) =>
              /^[A-Za-z0-9_]+$/.test(value) && value.length <= MAX_NAME
                ? undefined
                : vscode.l10n.t('Letters, digits and _, at most {0}', MAX_NAME),
          }));

        if (!newName) {
          return undefined;
        }

        const result = applyAnimationEdit(animation, change);
        const fileName = `${newName.toLowerCase()}.w3d`;
        const file = archives.isReadOnlyUri(uri)
          ? await vscode.window.showSaveDialog({
              defaultUri: vscode.workspace.workspaceFolders?.[0]
                ? vscode.Uri.joinPath(
                    vscode.workspace.workspaceFolders[0].uri,
                    fileName,
                  )
                : undefined,
              filters: { 'W3D models': ['w3d'] },
            })
          : vscode.Uri.joinPath(uri, '..', fileName);

        if (!file) {
          return undefined;
        }

        await vscode.workspace.fs.writeFile(
          file,
          writeW3dAnimation({ ...result, name: newName.toUpperCase() }),
        );
        void vscode.window.showInformationMessage(
          vscode.l10n.t('{0} written: {1} frames at {2} a second. Name it {3}.{4} in an INI file.', newName.toUpperCase(), result.frameCount, result.frameRate, animation.hierarchyName, newName.toUpperCase()),
        );
        return file;
      } catch (error) {
        void vscode.window.showErrorMessage((error as Error).message);
        return undefined;
      }
    },
  );
