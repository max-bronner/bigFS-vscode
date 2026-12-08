import type { FoundModelProgram } from '../../node/findModelPrograms';
import { l10n } from '../../core/l10n';
import { getProgramName } from '../../node/programHost';

export type ModelProgramChoice = {
  id: string;
  label: string;
  description?: string;
  detail?: string;
} & (
  | { kind: 'blender'; program: string; isFound: boolean }
  | { kind: 'command'; commandLine: string }
  | { kind: 'program'; program: string }
  | { kind: 'openWith' }
);

export interface ModelProgramSources {
  found: readonly FoundModelProgram[];
  blenderPath: string;
  commandLine: string;
  remembered: readonly string[];
  last?: string;
}


export const listModelProgramChoices = ({ found, blenderPath, commandLine, remembered, last }: ModelProgramSources): ModelProgramChoice[] => {
  const blenders: ModelProgramChoice[] = found.map((program) => ({
    id: `blender:${program.path}`,
    kind: 'blender',
    label: program.version ? `${program.name} ${program.version}` : program.name,
    description: program.source === 'setting' ? 'bigfs.modelBridge.blenderPath' : program.path,
    program: program.path,
    isFound: true,
  }));
  const missingBlender: ModelProgramChoice[] =
    blenderPath.trim() && !found.some((program) => program.source === 'setting')
      ? [{ id: `blender:${blenderPath.trim()}`, kind: 'blender', label: 'Blender', description: l10n.t('not found at {0}', blenderPath.trim()), program: blenderPath.trim(), isFound: false }]
      : [];
  const command: ModelProgramChoice[] = commandLine.trim()
    ? [{ id: `command:${commandLine.trim()}`, kind: 'command', label: l10n.t('Configured command'), description: commandLine.trim(), commandLine: commandLine.trim() }]
    : [];
  const programs: ModelProgramChoice[] = remembered.map((program) => ({
    id: `program:${program}`,
    kind: 'program',
    label: getProgramName(program),
    description: program,
    program,
  }));
  const choices = [...blenders, ...missingBlender, ...command, ...programs];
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
      description: l10n.t('any program that opens and saves GLB'),
      detail: choices.length ? undefined : l10n.t('No 3D program that round-trips glTF was found here; pick the program to open the model in.'),
    },
  ];
};
