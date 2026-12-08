import type { AgentTool } from './agentTool';
import { CHECK_TOOLS } from './checkTools';
import { DEFINITION_TOOLS } from './definitionTools';
import { GAME_FILE_TOOLS } from './gameFileTools';
import { GUIDE_TOOLS } from './guideTools';
import { OBJECT_TOOLS } from './objectTools';
import { MAP_TOOLS } from './mapTools';
import { SCHEMA_TOOLS } from './schemaTools';
import { STRING_TOOLS } from './stringTools';
import { WORKSPACE_TOOLS } from './workspaceTools';
import { WRITE_TOOLS } from './writeTools';

export const AGENT_TOOL_CATALOGUE: readonly AgentTool[] = [
  ...WORKSPACE_TOOLS,
  ...DEFINITION_TOOLS,
  ...SCHEMA_TOOLS,
  ...CHECK_TOOLS,
  ...GAME_FILE_TOOLS,
  ...STRING_TOOLS,
  ...GUIDE_TOOLS,
  ...WRITE_TOOLS,
  ...OBJECT_TOOLS,
  ...MAP_TOOLS,
];
