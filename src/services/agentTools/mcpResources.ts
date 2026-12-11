const SCHEME = 'bigfs://';

export const WORKSPACE_RESOURCE = {
  uri: `${SCHEME}workspace`,
  name: 'workspace',
  title: 'bigFS workspace',
  description: 'The workspace as bigFS reads it: each folder with its game and load order, the INI index state, the language and the places writes go to.',
  mimeType: 'text/plain',
};

export const RESOURCE_TEMPLATES = [
  {
    uriTemplate: `${SCHEME}definition/{kind}/{name}`,
    name: 'definition',
    title: 'INI definition',
    description: 'The text of the definition the game uses (the winning copy in the load order), e.g. bigfs://definition/Object/<name>. Add ?folder=<label> to read through another folder.',
    mimeType: 'text/plain',
  },
  {
    uriTemplate: `${SCHEME}object/{name}`,
    name: 'object',
    title: 'Object overview',
    description: 'An object as the object graph editor reads it: lineage, modules, weapons, armour, upgrades and costs.',
    mimeType: 'text/plain',
  },
  {
    uriTemplate: `${SCHEME}schema/{block}`,
    name: 'schema',
    title: 'INI grammar of a block',
    description: 'The fields and child blocks a block takes with their engine types; steps joined by ">", e.g. "Object > ArmorSet".',
    mimeType: 'text/plain',
  },
  {
    uriTemplate: `${SCHEME}file/{+gamePath}`,
    name: 'file',
    title: 'Game file',
    description: 'A text file as the game sees it at a game path, e.g. bigfs://file/data/ini/weapon.ini, from whichever archive or folder wins.',
    mimeType: 'text/plain',
  },
];

export interface ResourceCall {
  tool: string;
  input: Record<string, unknown>;
}

const decodeStep = (step: string): string | undefined => {
  try {
    return decodeURIComponent(step);
  } catch {
    return undefined;
  }
};

export const resolveResourceCall = (uri: string): ResourceCall | undefined => {
  if (!uri.startsWith(SCHEME)) {
    return undefined;
  }

  const [address, query = ''] = uri.slice(SCHEME.length).split('?', 2);
  const folder = new URLSearchParams(query).get('folder');
  const steps = address.split('/').map(decodeStep);

  if (steps.some((step) => step === undefined || step === '')) {
    return undefined;
  }

  const [kind, ...rest] = steps as string[];
  const withFolder = (input: Record<string, unknown>) => ({ ...input, ...(folder ? { folder } : {}) });

  switch (kind) {
    case 'workspace':
      return rest.length === 0 ? { tool: 'bigfs_describeWorkspace', input: {} } : undefined;
    case 'definition':
      return rest.length === 2 ? { tool: 'bigfs_readDefinition', input: withFolder({ kind: rest[0], name: rest[1] }) } : undefined;
    case 'object':
      return rest.length === 1 ? { tool: 'bigfs_describeObject', input: withFolder({ name: rest[0] }) } : undefined;
    case 'schema':
      return rest.length === 1 ? { tool: 'bigfs_describeSchema', input: { block: rest[0] } } : undefined;
    case 'file':
      return rest.length > 0 ? { tool: 'bigfs_readGameFile', input: withFolder({ path: rest.join('/') }) } : undefined;
    default:
      return undefined;
  }
};
