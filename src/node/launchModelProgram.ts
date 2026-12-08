import { findUnsafeValue as findUnsafePlaceholder, launchProgram, splitCommandLine as splitWithPlaceholders, toProgramCommand } from './launchProgram';

export interface ModelProgramValues {
  glb: string;
  folder: string;
  out: string;
}

const toPlaceholders = ({ glb, folder, out }: ModelProgramValues) => ({ glb, folder, out });

export const splitCommandLine = (commandLine: string, values: ModelProgramValues): string[] => splitWithPlaceholders(commandLine, toPlaceholders(values));

export const findUnsafeValue = (
  commandLine: string,
  values: ModelProgramValues,
  platform: NodeJS.Platform = process.platform,
): { key: keyof ModelProgramValues; value: string } | undefined =>
  findUnsafePlaceholder(commandLine, toPlaceholders(values), platform) as { key: keyof ModelProgramValues; value: string } | undefined;

export const launchModelProgram = async (commandLine: string, values: ModelProgramValues): Promise<void> =>
  launchProgram(toProgramCommand(commandLine, toPlaceholders(values)), values.folder);
