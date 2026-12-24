import * as assert from "assert";
import { readFileSync } from "fs";
import { join } from "path";
import {
  extendSageSchemaFile,
  readCustomFields,
} from "../../formats/ini/extendSageSchema";
import type { CustomIniField } from "../../formats/ini/extendSageSchema";
import { parseSageIni } from "../../formats/ini/sageIniParser";
import { findSageIniProblems } from "../../formats/ini/sageIniProblems";
import { createSageIniSchema } from "../../formats/ini/sageIniSchema";
import { readSageIniSchemaFile } from "./loadSageIniSchema";

const build = (fields: CustomIniField[]) => {
  const { file, missingBlocks } = extendSageSchemaFile(
    readSageIniSchemaFile(),
    [{ label: "custom", fields }],
  );

  return { schema: createSageIniSchema(file, "rotwk"), missingBlocks };
};
const problemsOf = (
  schema: ReturnType<typeof build>["schema"],
  lines: string[],
) =>
  findSageIniProblems(parseSageIni(lines, schema), schema).map(
    ({ line, message }) => `${line}: ${message}`,
  );

const OBJECT = ["Object Thing", "  ManaCost = 5", "End"];

suite("Custom INI fields", () => {
  test("a field no block takes is a problem until it is declared", () => {
    assert.strictEqual(problemsOf(build([]).schema, OBJECT).length, 1);
    assert.deepStrictEqual(
      problemsOf(
        build([{ name: "ManaCost", blocks: ["Object"], type: "Int" }]).schema,
        OBJECT,
      ),
      [],
    );
  });

  test("a module type and a nested block path take a field too, and an alias shares its target", () => {
    const { schema } = build([
      { name: "Wisdom", blocks: ["ActiveBody"] },
      {
        name: "NoBattleHeroPool",
        blocks: ["LivingWorldCampaign > Scenario"],
        type: "Bool",
      },
      { name: "ManaCost", blocks: ["Object"] },
    ]);

    assert.deepStrictEqual(
      problemsOf(schema, [
        "Object Thing",
        "  Body = ActiveBody ModuleTag_01",
        "    Wisdom = 3",
        "  End",
        "End",
      ]),
      [],
    );
    assert.deepStrictEqual(
      problemsOf(schema, ["ChildObject Kid Thing", "  ManaCost = 2", "End"]),
      [],
    );
    assert.strictEqual(
      schema.getEngineField("NoBattleHeroPool")?.source,
      "custom",
    );
  });

  test("the type, vocabulary and references of a field are what it declares", () => {
    const { schema } = build([
      {
        name: "Mood",
        blocks: ["Object"],
        values: ["CALM", "ANGRY"],
        description: "How it feels.",
      },
      {
        name: "NeedsUpgrade",
        blocks: ["Object"],
        type: "Ref",
        references: ["Upgrade"],
      },
    ]);

    assert.deepStrictEqual(schema.getEngineField("mood"), {
      type: "Enum",
      used: true,
      source: "custom",
      description: "How it feels.",
    });
    assert.deepStrictEqual(schema.getEnumValues("Mood"), ["CALM", "ANGRY"]);
    assert.deepStrictEqual(schema.getReferenceNamespaces("NeedsUpgrade"), [
      "Upgrade",
    ]);
  });

  test("a field the engine knows keeps its type and gains the block", () => {
    const { schema } = build([
      { name: "MaxHealth", blocks: ["Object"], type: "Bool" },
    ]);

    assert.notStrictEqual(schema.getEngineField("MaxHealth")?.type, "Bool");
    assert.strictEqual(schema.getEngineField("MaxHealth")?.source, undefined);
  });

  test("a game list limits where a field is known", () => {
    const { schema } = build([
      { name: "ManaCost", blocks: ["Object"], games: ["bfme2"] },
    ]);

    assert.strictEqual(problemsOf(schema, OBJECT).length, 1);
  });

  test("blocks the grammar lacks are reported, and the shipped file is not changed", () => {
    const before = readFileSync(
      join(__dirname, "../../../assets/sageIniSchema.json"),
      "utf8",
    );
    const { missingBlocks } = build([
      { name: "Wisdom", blocks: ["NoSuchBlock", "Object"] },
    ]);

    assert.deepStrictEqual([...missingBlocks], [["NoSuchBlock", ["Wisdom"]]]);
    assert.strictEqual(build([]).schema.getEngineField("Wisdom"), undefined);
    assert.strictEqual(
      before,
      readFileSync(
        join(__dirname, "../../../assets/sageIniSchema.json"),
        "utf8",
      ),
    );
  });

  test("entries a hand edit broke are left out", () => {
    assert.deepStrictEqual(
      readCustomFields([
        { name: "Good", blocks: [" Object "], type: "Int" },
        { name: "Bad Name", blocks: ["Object"] },
        { name: "NoBlocks", blocks: [] },
        { name: "BadType", blocks: ["Object"], type: "Quaternion" },
        "text",
        null,
      ]),
      [
        { name: "Good", blocks: ["Object"], type: "Int" },
        { name: "BadType", blocks: ["Object"] },
      ],
    );
    assert.deepStrictEqual(readCustomFields("nope"), []);
  });

  test("the bundled pySAGE set reads in full and takes its fields", () => {
    const bundled = JSON.parse(
      readFileSync(
        join(__dirname, "../../../assets/sageIniExtensions.json"),
        "utf8",
      ),
    ).extensions.pysage;
    const fields = readCustomFields(bundled.fields);
    const { file, missingBlocks } = extendSageSchemaFile(
      readSageIniSchemaFile(),
      [{ label: "pySAGE", fields, isQuiet: true }],
    );
    const schema = createSageIniSchema(file, "rotwk");

    assert.strictEqual(fields.length, bundled.fields.length);
    assert.deepStrictEqual([...missingBlocks.keys()], []);
    assert.strictEqual(
      schema.getEngineField("CommandPointCost")?.source,
      "pySAGE",
    );
  });
});
