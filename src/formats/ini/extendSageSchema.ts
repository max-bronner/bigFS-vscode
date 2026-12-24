import type { SageGame } from "./sageIniSchema";

export const CUSTOM_FIELD_TYPES = [
  "Bool",
  "Int",
  "Real",
  "Percent",
  "String",
  "Enum",
  "Ref",
  "RefList",
  "Color",
  "Coord3D",
  "NumPair",
  "AssetPath",
  "BitFlags",
  "Composite",
  "unknown",
] as const;

export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export interface CustomIniField {
  name: string;
  blocks: readonly string[];
  type?: CustomFieldType;
  values?: readonly string[];
  references?: readonly string[];
  description?: string;
  games?: readonly SageGame[];
}

export interface FieldSource {
  fields: readonly CustomIniField[];
  label: string;
  isQuiet?: boolean;
}

interface LooseSchemaFile {
  contexts: { n: string; f: [string, number][]; w: number; c: unknown[] }[];
  fileScope: Record<string, number>;
  modules: Record<string, number>;
  aliases?: Record<string, string>;
  fields: Record<string, { t: string; u: 0 | 1; d?: string; s?: string }>;
  references: Record<string, string[]>;
  enumValues: Record<string, string[]>;
  [key: string]: unknown;
}

export interface ExtendedSchemaFile<File> {
  file: File;
  missingBlocks: Map<string, string[]>;
}

const GAME_BITS: Record<SageGame, number> = { bfme2: 1, rotwk: 2, bfme1: 3 };

export const isValidFieldName = (name: string): boolean =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);

export const extendSageSchemaFile = <File extends object>(
  parsed: File,
  sources: readonly FieldSource[],
): ExtendedSchemaFile<File> => {
  const missingBlocks = new Map<string, string[]>();

  if (!sources.some((source) => source.fields.length)) {
    return { file: parsed, missingBlocks };
  }

  const base = parsed as unknown as LooseSchemaFile;
  const file: LooseSchemaFile = {
    ...base,
    contexts: base.contexts.slice(),
    fields: { ...base.fields },
    references: { ...base.references },
    enumValues: { ...base.enumValues },
  };
  const byName = (table: Record<string, number>, name: string) =>
    Object.entries(table).find(
      ([key]) => key.toLowerCase() === name.toLowerCase(),
    )?.[1];
  const findContext = (block: string): number[] => {
    const name = block.toLowerCase();
    const names = [
      name,
      ...Object.entries(base.aliases ?? {})
        .filter(([, target]) => target.toLowerCase() === name)
        .map(([alias]) => alias.toLowerCase()),
    ];
    const found = names
      .flatMap((each) => [
        byName(base.fileScope, each),
        byName(base.modules, each),
      ])
      .filter((id): id is number => id !== undefined);

    if (found.length) {
      return [...new Set(found)];
    }

    return base.contexts.flatMap((context, id) => {
      const path = context.n.toLowerCase();

      return path === name || path.endsWith(` > ${name}`) ? [id] : [];
    });
  };
  const copied = new Set<number>();

  for (const { fields, label, isQuiet } of sources) {
    for (const field of fields) {
      if (!isValidFieldName(field.name)) {
        continue;
      }

      const key = field.name.toLowerCase();
      const mask = field.games?.length
        ? field.games.reduce((all, game) => all | GAME_BITS[game], 0)
        : 3;
      let isPlaced = false;

      for (const block of field.blocks) {
        const ids = findContext(block);

        if (!ids.length) {
          if (!isQuiet) {
            missingBlocks.set(block, [...(missingBlocks.get(block) ?? []), field.name]);
          }
          continue;
        }
        for (const id of ids) {
          if (!copied.has(id)) {
            file.contexts[id] = {
              ...file.contexts[id],
              f: file.contexts[id].f.slice(),
            };
            copied.add(id);
          }

          const context = file.contexts[id];
          const at = context.f.findIndex(
            ([name]) => name.toLowerCase() === key,
          );

          if (at < 0) {
            context.f.push([field.name, mask]);
          } else {
            context.f[at] = [context.f[at][0], context.f[at][1] | mask];
          }
          isPlaced = true;
        }
      }

      if (!isPlaced || key in base.fields) {
        continue;
      }

      const type =
        field.values?.length && !field.type ? "Enum" : field.type ?? "unknown";

      file.fields[key] = {
        t: type,
        u: 1,
        s: label,
        ...(field.description ? { d: field.description } : {}),
      };

      if (field.values?.length) {
        file.enumValues[key] = [...field.values];
      }
      if (field.references?.length) {
        file.references[key] = [...field.references];
      }
    }
  }

  return { file: file as unknown as File, missingBlocks };
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

const readTexts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter(isText).map((text) => text.trim()) : [];

export const readCustomFields = (value: unknown): CustomIniField[] =>
  (Array.isArray(value) ? value : []).flatMap((entry: unknown) => {
    const item = entry as Record<string, unknown> | null;
    const blocks = readTexts(item?.blocks);

    if (
      !item ||
      !isText(item.name) ||
      !isValidFieldName(item.name.trim()) ||
      !blocks.length
    ) {
      return [];
    }

    const type = (CUSTOM_FIELD_TYPES as readonly unknown[]).includes(item.type)
      ? (item.type as CustomFieldType)
      : undefined;
    const values = readTexts(item.values);
    const references = readTexts(item.references);
    const games = readTexts(item.games).filter(
      (game): game is SageGame => game in GAME_BITS,
    );

    return [
      {
        name: item.name.trim(),
        blocks,
        ...(type ? { type } : {}),
        ...(values.length ? { values } : {}),
        ...(references.length ? { references } : {}),
        ...(isText(item.description)
          ? { description: item.description.trim() }
          : {}),
        ...(games.length ? { games } : {}),
      },
    ];
  });
