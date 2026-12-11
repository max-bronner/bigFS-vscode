import type { AgentTool } from './agentTool';
import { APT_TOOLS } from './aptTools';
import { ASSET_TOOLS } from './assetTools';
import { CHECK_TOOLS } from './checkTools';
import { DEFINITION_TOOLS } from './definitionTools';
import { GAME_FILE_TOOLS } from './gameFileTools';
import { GUIDE_TOOLS } from './guideTools';
import { INI_EDIT_TOOLS } from './iniEditTools';
import { OBJECT_TOOLS } from './objectTools';
import { PACKAGE_TOOLS } from './packageTools';
import { REVERT_TOOLS } from './revertTools';
import { MAP_TOOLS } from './mapTools';
import { SCHEMA_TOOLS } from './schemaTools';
import { STRING_TOOLS } from './stringTools';
import { WND_TOOLS } from './wndTools';
import { WORKSPACE_TOOLS } from './workspaceTools';
import { WRITE_TOOLS } from './writeTools';

export const AGENT_TOOL_CATALOGUE: readonly AgentTool[] = [
  ...WORKSPACE_TOOLS,
  ...DEFINITION_TOOLS,
  ...SCHEMA_TOOLS,
  ...CHECK_TOOLS,
  ...GAME_FILE_TOOLS,
  ...ASSET_TOOLS,
  ...STRING_TOOLS,
  ...GUIDE_TOOLS,
  ...WRITE_TOOLS,
  ...INI_EDIT_TOOLS,
  ...OBJECT_TOOLS,
  ...MAP_TOOLS,
  ...APT_TOOLS,
  ...WND_TOOLS,
  ...PACKAGE_TOOLS,
  ...REVERT_TOOLS,
];

export const RESERVED_TOOL_NAMES: readonly string[] = ['bigfs_editMap'];
