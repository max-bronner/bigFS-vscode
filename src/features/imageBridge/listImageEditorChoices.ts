import { l10n } from '../../core/l10n';
import { getProgramName } from '../../node/programHost';
import { IMAGE_EDITOR_NAMES } from '../../node/findImageEditors';
import type { FoundImageEditor, ImageEditorId } from '../../node/findImageEditors';

export type ImageEditorChoice = {
  id: string;
  label: string;
  description?: string;
  detail?: string;
  remembered?: string;
} & ({ kind: 'editor'; editor: ImageEditorId; program: string } | { kind: 'program'; program: string } | { kind: 'openWith' });

export interface ImageEditorSources {
  found: readonly FoundImageEditor[];
  remembered: readonly string[];
  last?: string;
}


const toEditorChoice = (editor: FoundImageEditor): ImageEditorChoice => ({
  id: `editor:${editor.id}`,
  kind: 'editor',
  label: editor.name,
  description: editor.path,
  editor: editor.id,
  program: editor.path,
});

const toProgramChoice = (program: string, isRemembered: boolean): ImageEditorChoice => ({
  id: `program:${program}`,
  kind: 'program',
  label: getProgramName(program),
  description: program,
  program,
  remembered: isRemembered ? program : undefined,
});

export const listImageEditorChoices = ({ found, remembered, last }: ImageEditorSources): ImageEditorChoice[] => {
  const choices = [...found.map(toEditorChoice), ...remembered.map((program) => toProgramChoice(program, true))];
  const lastIndex = choices.findIndex((choice) => choice.id === last);

  if (lastIndex > 0) {
    choices.unshift(...choices.splice(lastIndex, 1));
  }
  return [
    ...choices,
    {
      id: 'openWith',
      kind: 'openWith',
      label: l10n.t('Open with…'),
      description: l10n.t('any program that opens and saves the image'),
      detail: choices.length ? undefined : l10n.t('None of Photoshop, GIMP, Paint.NET, Krita or Affinity Photo was found here; pick the program to open the image in.'),
    },
  ];
};

export const findDefaultEditorChoice = (setting: string, found: readonly FoundImageEditor[]): ImageEditorChoice | undefined => {
  const wanted = setting.trim();

  if (!wanted) {
    return undefined;
  }
  if (Object.hasOwn(IMAGE_EDITOR_NAMES, wanted)) {
    const editor = found.find((each) => each.id === wanted);

    return editor && toEditorChoice(editor);
  }
  return toProgramChoice(wanted, false);
};
