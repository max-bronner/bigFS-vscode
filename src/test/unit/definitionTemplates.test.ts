import * as assert from 'assert';
import { parseSageIni } from '../../formats/ini/sageIniParser';
import type { SageBlock } from '../../formats/ini/sageIniParser';
import { findSageIniProblems } from '../../formats/ini/sageIniProblems';
import { ROOT_CONTEXT } from '../../formats/ini/sageIniSchema';
import { TEMPLATE_KINDS, writeDefinitionTemplate } from '../../game/objects/definitionTemplates';
import { readBlockCard } from '../../game/objects/objectBlocks';
import { loadSageIniSchema } from './loadSageIniSchema';

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)%?$/;

suite('Definition templates', () => {
  for (const game of ['rotwk', 'bfme2'] as const) {
    test(`every template is a top-level definition whose every keyword and value ${game} accepts`, () => {
      const schema = loadSageIniSchema(game);
      const kinds = schema.getContextKeywords(ROOT_CONTEXT).map((each) => each.name);

      for (const key of TEMPLATE_KINDS) {
        const keyword = kinds.find((each) => each.toLowerCase() === key);

        assert.ok(keyword, `${key} is read at the top of a file`);

        const lines = writeDefinitionTemplate(keyword, 'Mod_Test');
        const parsed = parseSageIni(lines, schema);
        const problems = findSageIniProblems(parsed, schema);
        const unknown = parsed.statements.filter((statement) => !statement.isKnown).map((statement) => statement.keyword.text);

        assert.deepStrictEqual([problems.map((each) => each.message), unknown], [[], []], `${keyword}:\n${lines.join('\n')}`);
        assert.strictEqual(parsed.blocks.length, 1);
        assert.strictEqual(parsed.blocks[0].name, 'Mod_Test');

        const check = (block: SageBlock) => {
          for (const field of readBlockCard(schema, parsed, lines, block, () => undefined).fields) {
            const words = field.value.split(/\s+/);
            const shown = `${keyword} ${field.keyword} = ${field.value}`;
            const type = schema.getEngineField(field.keyword)?.type;
            const values = new Set(schema.getEnumValues(field.keyword).map((value) => value.toLowerCase()));

            if (type === 'Real' || type === 'Int') {
              assert.ok(words.every((word) => NUMBER.test(word)), shown);
            } else if (type === 'Bool') {
              assert.match(field.value, /^(yes|no)$/i, shown);
            } else if ((type === 'Enum' || type === 'BitFlags') && values.size) {
              assert.ok(words.every((word) => values.has(word.toLowerCase().replace(/^[+-]/, ''))), shown);
            }
          }
          block.children.forEach(check);
        };

        check(parsed.blocks[0]);
      }
    });
  }

  test('a kind with no template is written as an empty block', () => {
    assert.deepStrictEqual(writeDefinitionTemplate('CommandSet', 'Mod_Set'), ['CommandSet Mod_Set', 'End']);
  });
});
