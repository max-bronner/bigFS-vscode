import { createHash } from 'crypto';
import { readFile, readdir } from 'fs/promises';
import * as path from 'path';
import { parseFrontmatter } from '../../core/parseFrontmatter';
import type { FrontmatterValue } from '../../core/parseFrontmatter';

export const SKILLS_EXTENSION = 'io.modelcontextprotocol/skills';

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const MAX_SKILL_FILES = 512;
const MAX_SKILL_BYTES = 16 * 1024 * 1024;

const MAX_DEPTH = 8;

export interface SkillFile {
  uri: string;
  bytes: Uint8Array;
  digest: string;
  mimeType: string;
}

export interface KitSkill {
  name: string;
  description: string;
  uri: string;
  frontmatter: Record<string, FrontmatterValue>;
  files: readonly SkillFile[];
}

const guessMimeType = (name: string): string =>
  ({ '.md': 'text/markdown', '.txt': 'text/plain', '.json': 'application/json', '.ini': 'text/plain' })[path.extname(name).toLowerCase()] ??
  'application/octet-stream';

const listFiles = async (folder: string, relative = '', depth = 0): Promise<string[]> => {
  if (depth > MAX_DEPTH) {
    return [];
  }

  const entries = await readdir(path.join(folder, relative), { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const below = relative ? `${relative}/${entry.name}` : entry.name;

    if (entry.name.startsWith('.')) {
      continue;
    }
    if (entry.isDirectory()) {
      files.push(...(await listFiles(folder, below, depth + 1)));
    } else if (entry.isFile()) {
      files.push(below);
    }
    if (files.length > MAX_SKILL_FILES) {
      break;
    }
  }
  return files;
};

const formatSkillUri = (name: string, relative: string): string =>
  `skill://${name}/${relative.split('/').map(encodeURIComponent).join('/')}`;

const readSkill = async (folder: string, name: string): Promise<KitSkill | string> => {
  const relatives = await listFiles(folder);

  if (!relatives.includes('SKILL.md')) {
    return 'it has no SKILL.md';
  }
  if (relatives.length > MAX_SKILL_FILES) {
    return `it holds more than ${MAX_SKILL_FILES} files`;
  }

  const files: SkillFile[] = [];
  let total = 0;

  for (const relative of ['SKILL.md', ...relatives.filter((file) => file !== 'SKILL.md')]) {
    const bytes = new Uint8Array(await readFile(path.join(folder, ...relative.split('/'))));

    total += bytes.byteLength;
    if (total > MAX_SKILL_BYTES) {
      return `it is larger than ${MAX_SKILL_BYTES} bytes`;
    }
    files.push({
      uri: formatSkillUri(name, relative),
      bytes,
      digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
      mimeType: guessMimeType(relative),
    });
  }

  const parsed = parseFrontmatter(Buffer.from(files[0].bytes).toString('utf8'));
  const { name: named, description } = parsed?.data ?? {};

  if (!parsed) {
    return 'its SKILL.md does not open with --- frontmatter';
  }
  if (typeof named !== 'string' || named !== name || !SKILL_NAME.test(named) || named.length > 64) {
    return `its frontmatter name must equal the folder name "${name}" (lowercase letters, digits and single hyphens)`;
  }
  if (typeof description !== 'string' || description.length === 0 || [...description].length > 1024) {
    return 'its frontmatter description must be 1 to 1024 characters';
  }
  return { name, description, uri: files[0].uri, frontmatter: parsed.data, files };
};

export const loadSkills = async (folder: string, warn: (message: string) => void = () => undefined): Promise<KitSkill[]> => {
  let entries;

  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch {
    return [];
  }

  const skills: KitSkill[] = [];

  for (const entry of entries.filter((item) => item.isDirectory() && !item.name.startsWith('.')).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const read = await readSkill(path.join(folder, entry.name), entry.name).catch((error: unknown) => `it could not be read: ${String(error)}`);

    if (typeof read === 'string') {
      warn(`Skipped the agent kit skill ${entry.name}: ${read}`);
    } else {
      skills.push(read);
    }
  }
  return skills;
};

export const describeSkill = (skill: KitSkill) => ({
  uri: skill.uri,
  frontmatter: skill.frontmatter,
  resources: skill.files
    .map(({ uri, digest, bytes }) => ({ uri, digest, size: bytes.byteLength }))
    .sort((a, b) => (a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : 0)),
});

export const listSkillResources = (skills: readonly KitSkill[]) =>
  skills.map((skill) => ({
    uri: skill.uri,
    name: skill.name,
    description: skill.description,
    mimeType: 'text/markdown',
    size: skill.files[0].bytes.byteLength,
  }));

export const findSkillFile = (skills: readonly KitSkill[], uri: string): SkillFile | undefined => {
  const decode = (text: string) => {
    try {
      return decodeURI(text);
    } catch {
      return text;
    }
  };
  const wanted = decode(uri);

  return skills.flatMap((skill) => skill.files).find((file) => decode(file.uri) === wanted);
};

const decodeExactText = (bytes: Uint8Array): string | undefined => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
};

export const formatSkillContents = (file: SkillFile) => {
  const text = decodeExactText(file.bytes);

  return text === undefined
    ? { uri: file.uri, mimeType: file.mimeType, blob: Buffer.from(file.bytes).toString('base64') }
    : { uri: file.uri, mimeType: file.mimeType, text };
};
