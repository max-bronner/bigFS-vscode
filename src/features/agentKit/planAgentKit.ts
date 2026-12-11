import { createHash } from 'crypto';
import type { AgentKitManifest, KitFile, KitChoice } from './agentKitManifest';

export interface KitRecord {
  readonly kit: number;
  readonly choices: readonly KitChoice[];
  readonly files: Readonly<Record<string, string>>;
}

export type KitFileOutcome = 'created' | 'updated' | 'unchanged' | 'kept' | 'unreadable';

export interface PlannedKitFile {
  readonly path: string;
  readonly outcome: KitFileOutcome;
  readonly text?: string;
}

export interface KitPlan {
  readonly files: readonly PlannedKitFile[];
  readonly record: KitRecord;
}

export interface KitPlanRequest {
  readonly manifest: AgentKitManifest;
  readonly sources: ReadonlyMap<string, string>;
  readonly choices: readonly KitChoice[];
  readonly current: ReadonlyMap<string, string>;
  readonly record?: KitRecord;
  readonly denyRules: readonly string[];
  readonly isGitRepository: boolean;
}

export const NEW_VERSION_SUFFIX = '.bigfs-new';

const GITIGNORE = '.gitignore';
const SECTION_END = '<!-- bigfs:end -->';
const SECTION = /<!-- bigfs:begin kit=\d+ -->\r?\n([\s\S]*?)<!-- bigfs:end -->[^\S\r\n]*(\r?\n)?/;

const toLf = (text: string): string => text.replace(/\r\n/g, '\n');
const hash = (text: string): string => createHash('sha256').update(toLf(text)).digest('hex');
const formatJson = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const withNewline = (text: string): string => (text.endsWith('\n') ? text : `${text}\n`);

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

const parseObject = (text: string): JsonObject | undefined => {
  try {
    const value: unknown = JSON.parse(text);

    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

const decide = (path: string, next: string, current: string | undefined, isUnedited: boolean): PlannedKitFile => {
  if (current === undefined) {
    return { path, outcome: 'created', text: next };
  }
  if (toLf(current) === toLf(next)) {
    return { path, outcome: 'unchanged' };
  }
  return { path, outcome: isUnedited ? 'updated' : 'kept', text: next };
};

const planCopy = (path: string, source: string, current: string | undefined, recorded: string | undefined) =>
  ({ file: decide(path, source, current, current !== undefined && hash(current) === recorded), managed: source });

const planSection = (path: string, version: number, source: string, current: string | undefined, recorded: string | undefined) => {
  const body = withNewline(source);
  const section = `<!-- bigfs:begin kit=${version} -->\n${body}${SECTION_END}\n`;

  if (current === undefined) {
    return { file: decide(path, section, current, true), managed: body };
  }
  const match = SECTION.exec(current);

  if (!match) {
    return { file: decide(path, `${withNewline(current)}\n${section}`, current, true), managed: body };
  }
  const next = current.slice(0, match.index) + section + current.slice(match.index + match[0].length);
  const isUnedited = toLf(match[1]) === body || hash(match[1]) === recorded;

  return { file: decide(path, next, current, isUnedited), managed: body };
};

const pickManaged = (template: JsonObject, value: JsonObject): JsonObject =>
  Object.fromEntries(
    Object.entries(template).map(([key, inner]) => [
      key,
      isObject(inner)
        ? Object.fromEntries(Object.keys(inner).map((name) => [name, isObject(value[key]) ? (value[key] as JsonObject)[name] : undefined]))
        : value[key],
    ]),
  );

const planMerge = (path: string, source: string, current: string | undefined, recorded: string | undefined) => {
  const template = parseObject(source) ?? {};
  const managed = JSON.stringify(template);

  if (current === undefined) {
    return { file: decide(path, formatJson(template), current, true), managed };
  }
  const parsed = parseObject(current);

  if (!parsed) {
    return { file: { path, outcome: 'unreadable' as const, text: formatJson(template) }, managed };
  }
  const merged: JsonObject = { ...parsed };

  for (const [key, inner] of Object.entries(template)) {
    merged[key] = isObject(inner) && isObject(parsed[key]) ? { ...parsed[key], ...inner } : inner;
  }
  const had = JSON.stringify(pickManaged(template, parsed));
  const isUntouched = Object.values(pickManaged(template, parsed)).every(
    (inner) => inner === undefined || (isObject(inner) && Object.values(inner).every((value) => value === undefined)),
  );
  const isUnedited = isUntouched || had === managed || hash(had) === recorded;

  if (had === managed) {
    return { file: { path, outcome: 'unchanged' as const }, managed };
  }
  return { file: decide(path, formatJson(merged), current, isUnedited), managed };
};

const planDenyRules = (path: string, rules: readonly string[], current: string | undefined): PlannedKitFile => {
  const parsed = current === undefined ? {} : parseObject(current);

  if (!parsed) {
    return { path, outcome: 'unreadable' };
  }
  const permissions = isObject(parsed.permissions) ? parsed.permissions : {};
  const deny = Array.isArray(permissions.deny) ? (permissions.deny as unknown[]) : [];
  const added = rules.filter((rule) => !deny.includes(rule));

  if (current !== undefined && !added.length) {
    return { path, outcome: 'unchanged' };
  }
  const next = [...deny, ...added];

  return { path, outcome: current === undefined ? 'created' : 'updated', text: formatJson({ ...parsed, permissions: { ...permissions, deny: next } }) };
};

const planIgnoreLine = (line: string, current: string | undefined): PlannedKitFile => {
  if (current?.split(/\r?\n/).some((entry) => entry.trim() === line || entry.trim() === `/${line}`)) {
    return { path: GITIGNORE, outcome: 'unchanged' };
  }
  return current === undefined
    ? { path: GITIGNORE, outcome: 'created', text: `${line}\n` }
    : { path: GITIGNORE, outcome: 'updated', text: `${withNewline(current)}${line}\n` };
};

const listTargets = (manifest: AgentKitManifest, choices: readonly KitChoice[]): { file: KitFile; path: string }[] => {
  const seen = new Set<string>();

  return manifest.files.flatMap((file) =>
    choices.flatMap((choice) => {
      const path = file.targets[choice];

      return path && !seen.has(path) && seen.add(path) ? [{ file, path }] : [];
    }),
  );
};

export const listKitPaths = (manifest: AgentKitManifest, choices: readonly KitChoice[]): string[] => [
  ...listTargets(manifest, choices).map(({ path }) => path),
  ...(choices.includes(manifest.denyRules.choice) ? [manifest.denyRules.path, GITIGNORE] : []),
];

export const planAgentKit = (request: KitPlanRequest): KitPlan => {
  const { manifest, sources, choices, current, record, isGitRepository } = request;
  const hashes: Record<string, string> = { ...record?.files };
  const files: PlannedKitFile[] = [];

  for (const { file, path } of listTargets(manifest, choices)) {
    const source = sources.get(file.source) ?? '';
    const before = current.get(path);
    const recorded = record?.files[path];
    const planned =
      file.write === 'section'
        ? planSection(path, manifest.version, source, before, recorded)
        : file.write === 'merge'
          ? planMerge(path, source, before, recorded)
          : planCopy(path, source, before, recorded);

    files.push(planned.file);
    hashes[path] = hash(planned.managed);
  }
  const { path, choice } = manifest.denyRules;

  if (choices.includes(choice) && (request.denyRules.length || current.has(path))) {
    files.push(planDenyRules(path, request.denyRules, current.get(path)));
    if (isGitRepository) {
      files.push(planIgnoreLine(path, current.get(GITIGNORE)));
    }
  }
  return {
    files,
    record: {
      kit: manifest.version,
      choices: [...new Set([...(record?.choices ?? []), ...choices])],
      files: hashes,
    },
  };
};

export const parseKitRecord = (text: string | undefined): KitRecord | undefined => {
  const parsed = text === undefined ? undefined : parseObject(text);

  return parsed && typeof parsed.kit === 'number' && isObject(parsed.files) ? (parsed as unknown as KitRecord) : undefined;
};

export const formatKitRecord = (record: KitRecord): string => formatJson(record);
