import type { Uri } from 'vscode';
import type { SageIniSchema } from '../../formats/ini/sageIniSchema';
import type { OverviewFacts } from '../../game/objects/objectFacts';
import type { GraphPlace, ObjectGraph } from '../../game/objects/objectGraph';
import type { AbilityRecipeEffect } from '../../game/objects/planAbilityRecipe';
import type { UpgradeRecipeAnswers } from '../../game/objects/planUpgradeRecipe';
import type { ModTarget } from '../archives/modTargets';
import { readObjectGraph } from '../ini/readObjectGraph';
import type { ObjectGraphLookups } from '../ini/readObjectGraph';
import type { ParseCache } from '../ini/workspaceText';

export const OBJECT_EDIT_COMMAND = 'bigfs.editObjectForAgent';

export type ObjectEditAction = 'addUpgrade' | 'addAbility' | 'copyDefinition' | 'ownFile' | 'renameDefinition' | 'createDefinition';

export interface ObjectEditCall {
  action: ObjectEditAction;
  object?: { uri: string; line: number; name: string };
  target: ModTarget;
  kind?: string;
  definition?: string;
  name?: string;
  rewire?: boolean;
  leaveBroken?: boolean;
  upgrade?: UpgradeRecipeAnswers;
  ability?: { name: string; effect?: AbilityRecipeEffect['kind'] };
  dryRun: boolean;
}

export type ObjectEditAnswer = { text: string; files: { uri: Uri; change: 'create' | 'change' }[] } | { error: string };

export interface ObjectReading {
  graph: ObjectGraph;
  facts: OverviewFacts;
}

export interface ObjectToolServices {
  readObject(object: { uri: Uri; line: number; name: string }, from: Uri): Promise<ObjectReading | undefined>;
  runEdit(call: ObjectEditCall): Promise<ObjectEditAnswer | undefined>;
}

export interface ObjectToolLookups extends Pick<ObjectGraphLookups, 'index' | 'locator'> {
  getSchema(): Promise<SageIniSchema>;
  createParses(): Pick<ParseCache, 'get' | 'getFile'>;
  describePlace(uri: Uri, line: number, thisFile: Uri): GraphPlace;
  runCommand(command: string, request: unknown): Thenable<unknown>;
}

export const createObjectToolServices = (lookups: ObjectToolLookups): ObjectToolServices => ({
  readObject: async (object, from) => {
    const reading = await readObjectGraph(
      {
        index: lookups.index,
        locator: lookups.locator,
        parses: lookups.createParses(),
        describePlace: (uri, line) => lookups.describePlace(uri, line, object.uri),
      },
      { schema: await lookups.getSchema(), uri: object.uri, name: object.name, line: object.line, from },
    );

    return reading && { graph: reading.built.graph, facts: await reading.readFacts() };
  },
  runEdit: async (call) => (await lookups.runCommand(OBJECT_EDIT_COMMAND, { ...call, quiet: true })) as ObjectEditAnswer | undefined,
});
