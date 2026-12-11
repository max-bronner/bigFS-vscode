export type KitChoice = 'claude' | 'agents' | 'guard';

export const KIT_CHOICES: readonly KitChoice[] = ['claude', 'agents', 'guard'];

export type KitWriteMode = 'copy' | 'section' | 'merge';

const WRITE_MODES: readonly KitWriteMode[] = ['copy', 'section', 'merge'];

export interface KitFile {
  readonly source: string;
  readonly write: KitWriteMode;
  readonly targets: Partial<Readonly<Record<KitChoice, string>>>;
}

export interface AgentKitManifest {
  readonly version: number;
  readonly files: readonly KitFile[];
  readonly denyRules: { readonly choice: KitChoice; readonly path: string };
  readonly record: string;
}

const SAFE_PATH = /^(?!\/)(?!.*(^|\/)\.\.?(\/|$))[^\\:*?"<>|]+$/;

const isChoice = (value: string): value is KitChoice => (KIT_CHOICES as readonly string[]).includes(value);

export const parseAgentKitManifest = (text: string): AgentKitManifest => {
  const manifest = JSON.parse(text) as AgentKitManifest;
  const paths = [
    manifest.record,
    manifest.denyRules?.path,
    ...(manifest.files ?? []).flatMap((file) => [file.source, ...Object.values(file.targets ?? {})]),
  ];
  const choices = [manifest.denyRules?.choice, ...(manifest.files ?? []).flatMap((file) => Object.keys(file.targets ?? {}))];

  if (!Number.isInteger(manifest.version) || !Array.isArray(manifest.files)) {
    throw new Error('The agent kit manifest has no version or no files.');
  }
  const unsafe = paths.find((path) => typeof path !== 'string' || !SAFE_PATH.test(path));

  if (unsafe !== undefined) {
    throw new Error(`The agent kit manifest names an unsafe path: ${String(unsafe)}`);
  }
  const unknown = choices.find((choice) => typeof choice !== 'string' || !isChoice(choice));

  if (unknown !== undefined) {
    throw new Error(`The agent kit manifest names an unknown choice: ${String(unknown)}`);
  }
  const unknownMode = manifest.files.find((file) => file.write !== undefined && !WRITE_MODES.includes(file.write));

  if (unknownMode) {
    throw new Error(`The agent kit manifest writes ${unknownMode.source} in an unknown way: ${String(unknownMode.write)}`);
  }
  return {
    ...manifest,
    files: manifest.files.map((file) => ({ source: file.source, write: file.write ?? 'copy', targets: file.targets ?? {} })),
  };
};
