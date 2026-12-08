import type { CancellationToken, Uri } from 'vscode';
import type { JsonInputSchema } from '../../core/validateJsonInput';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import type { ArchiveSource } from '../archives/archiveSource';
import type { GameFileRef, GameViewNode } from '../archives/gameViewModel';
import type { ModCopy } from '../archives/modCopies';
import type { ModTarget } from '../archives/modTargets';
import type { CopyPlan } from '../archives/writeModCopies';
import type { SageIniIndex } from '../ini/sageIniIndex';
import type { ObjectToolServices } from './objectToolServices';
import type { MapToolServices } from './createMapToolServices';

export interface AgentTool<Input = Record<string, unknown>> {
  name: string;
  displayName: string;
  toolReferenceName: string;
  userDescription: string;
  modelDescription: string;
  tags: readonly string[];
  inputSchema: JsonInputSchema;
  isReadOnly: boolean;
  isDestructive?: boolean;
  narrowHint: string;
  describeInvocation(input: Input): string;
  planChanges?(input: Input, context: AgentToolContext, token: CancellationToken): Promise<PlannedChanges>;
  run(input: Input, context: AgentToolContext, token: CancellationToken): Promise<string>;
}

export class AgentToolError extends Error {}

export interface PlannedChanges {
  title: string;
  files: readonly { path: string; change: 'create' | 'change' }[];
  refusal?: string;
  notes?: readonly string[];
}

export interface FilePlace {
  container: string;
  gamePath?: string;
  address: string;
  sourceId?: string;
}

export interface AgentArchive {
  source: ArchiveSource;
  path: string;
  listEntries(): Promise<string[]>;
}

export interface AgentWriteTarget extends ModTarget {
  label: string;
  source: ArchiveSource;
  isKept: boolean;
}

export type AgentIndex = Pick<
  SageIniIndex,
  | 'findDefinitions'
  | 'findDefinitionsInAnyNamespace'
  | 'countDefinitions'
  | 'getNames'
  | 'findReferences'
  | 'findMacro'
  | 'findMacroUses'
  | 'findString'
  | 'listStrings'
  | 'listStringPlaces'
  | 'findReplacement'
  | 'isNeverLoaded'
>;

export interface NewObjectCall {
  source: string;
  name: string;
  mode: 'inherit' | 'copy';
  text: string;
  commandSet?: string;
  folder: string;
  dryRun: boolean;
}

export type NewObjectAnswer =
  | { left: string[]; files: { uri: Uri; change: 'create' | 'change' }[] }
  | { error: string };

export interface AgentToolContext {
  getSources(): readonly ArchiveSource[];
  getStack(from: Uri): readonly ArchiveSource[];
  index: AgentIndex;
  isIndexReady(): boolean;
  whenIndexReady(): Promise<void>;
  getSchema(): Promise<SageIniSchema>;
  getLanguage(): string | undefined;
  readText(uri: Uri): Promise<string>;
  composeEffectiveObject(uri: Uri, line: number): Promise<string | undefined>;
  describeFile(uri: Uri): FilePlace;
  parseAddress(text: string): Uri | undefined;
  getGameRoot(from: Uri): Promise<GameViewNode>;
  getRefUri(ref: GameFileRef): Uri;
  readGameFile(ref: GameFileRef): Promise<Uint8Array | undefined>;
  listArchives(stack: readonly ArchiveSource[]): AgentArchive[];
  readGuide(topic: string): Promise<string | undefined>;
  listWriteTargets(): AgentWriteTarget[];
  keepWriteTarget(target: ModTarget): Promise<void>;
  planCopies(copies: readonly ModCopy[], target: ModTarget): Promise<CopyPlan>;
  writeCopies(copies: readonly ModCopy[], target: ModTarget): Promise<Uri[] | undefined>;
  runNewObject(call: NewObjectCall): Promise<NewObjectAnswer | undefined>;
  objects: ObjectToolServices;
  maps: MapToolServices;
}

export const defineAgentTool = <Input>(tool: AgentTool<Input>): AgentTool =>
  tool as unknown as AgentTool;
