import { readFile, readdir } from 'fs/promises';
import * as path from 'path';
import { isRecord } from '../../core/isRecord';
import { parseFrontmatter } from '../../core/parseFrontmatter';

const PROMPT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const MAX_PROMPTS = 200;
const MAX_PROMPT_BYTES = 64 * 1024;

export interface PromptArgument {
  name: string;
  description?: string;
  required: boolean;
}

export interface KitPrompt {
  name: string;
  description: string;
  arguments: readonly PromptArgument[];
  body: string;
}

const readArguments = (value: unknown): PromptArgument[] =>
  (Array.isArray(value) ? value : []).flatMap((item: unknown) =>
    isRecord(item) && typeof item.name === 'string' && /^[A-Za-z0-9_-]+$/.test(item.name)
      ? [
          {
            name: item.name,
            ...(typeof item.description === 'string' ? { description: item.description } : {}),
            required: item.required === 'true' || item.required === true,
          },
        ]
      : [],
  );

const readPrompt = (fileName: string, text: string): KitPrompt | string => {
  const parsed = parseFrontmatter(text);

  if (!parsed) {
    return 'it does not open with --- frontmatter';
  }

  const name = typeof parsed.data.name === 'string' ? parsed.data.name : path.basename(fileName, '.md');
  const { description } = parsed.data;

  if (!PROMPT_NAME.test(name)) {
    return `its name "${name}" must be lowercase letters, digits and single hyphens`;
  }
  if (typeof description !== 'string' || !description) {
    return 'it has no description';
  }
  return { name, description, arguments: readArguments(parsed.data.arguments), body: parsed.body.trim() };
};

export const loadPrompts = async (folder: string, warn: (message: string) => void = () => undefined): Promise<KitPrompt[]> => {
  let names: string[];

  try {
    names = (await readdir(folder)).filter((name) => name.toLowerCase().endsWith('.md')).sort();
  } catch {
    return [];
  }

  const prompts: KitPrompt[] = [];

  for (const fileName of names.slice(0, MAX_PROMPTS)) {
    const bytes = await readFile(path.join(folder, fileName)).catch(() => undefined);
    const read =
      !bytes ? 'it could not be read'
      : bytes.length > MAX_PROMPT_BYTES ? `it is larger than ${MAX_PROMPT_BYTES} bytes`
      : readPrompt(fileName, bytes.toString('utf8'));

    if (typeof read === 'string') {
      warn(`Skipped the agent kit prompt ${fileName}: ${read}`);
    } else if (prompts.some(({ name }) => name === read.name)) {
      warn(`Skipped the agent kit prompt ${fileName}: another file is named ${read.name} already`);
    } else {
      prompts.push(read);
    }
  }
  return prompts;
};

export const describePrompt = (prompt: KitPrompt) => ({
  name: prompt.name,
  description: prompt.description,
  arguments: prompt.arguments.map((argument) => ({ ...argument })),
});

export const renderPrompt = (prompt: KitPrompt, values: unknown): { description: string; messages: unknown[] } | string => {
  const given = isRecord(values) ? values : {};

  for (const argument of prompt.arguments) {
    const value = given[argument.name];

    if (value !== undefined && typeof value !== 'string') {
      return `Argument ${argument.name} must be text`;
    }
    if (argument.required && !value) {
      return `Prompt ${prompt.name} needs the argument ${argument.name}`;
    }
  }

  const known = new Set(prompt.arguments.map(({ name }) => name));
  const text = prompt.body.replace(/\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g, (placeholder, name: string) =>
    known.has(name) ? String(given[name] ?? '') : placeholder,
  );

  return { description: prompt.description, messages: [{ role: 'user', content: { type: 'text', text } }] };
};
