import * as assert from 'assert';
import { createHash } from 'crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { parseFrontmatter } from '../../core/parseFrontmatter';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import { loadPrompts, renderPrompt } from '../../services/agentTools/mcpPrompts';
import { describeSkill, findSkillFile, formatSkillContents, listSkillResources, loadSkills } from '../../services/agentTools/mcpSkills';

const writeFolder = (files: Record<string, string | Buffer>): string => {
  const root = mkdtempSync(path.join(tmpdir(), 'bigfs-kit-'));

  for (const [relative, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    writeFileSync(path.join(root, relative), typeof content === 'string' ? Buffer.from(content, 'utf8') : content);
  }
  return root;
};

const folders: string[] = [];
const kit = (files: Record<string, string | Buffer>) => {
  const root = writeFolder(files);

  folders.push(root);
  return root;
};

suite('Agent kit: frontmatter', () => {
  test('reads scalars, quoted text, folded blocks, inline lists and nested maps and lists', () => {
    const parsed = parseFrontmatter(
      [
        '---',
        'name: new-unit',
        'description: "Adds a unit: art, weapons and \\"buttons\\""',
        'license: \'MIT\'',
        '# a comment',
        'summary: >',
        '  one',
        '  two',
        'tags: [a, b]',
        'metadata:',
        '  bigfs-kit: "1"',
        'arguments:',
        '  - name: unit',
        '    required: true',
        '  - name: faction',
        '---',
        '',
        '# Body',
      ].join('\n'),
    );

    assert.deepStrictEqual(parsed?.data, {
      name: 'new-unit',
      description: 'Adds a unit: art, weapons and "buttons"',
      license: 'MIT',
      summary: 'one two',
      tags: ['a', 'b'],
      metadata: { 'bigfs-kit': '1' },
      arguments: [{ name: 'unit', required: 'true' }, { name: 'faction' }],
    });
    assert.strictEqual(parsed?.body, '# Body');
  });

  test('a file without an opening or closing --- has no frontmatter', () => {
    assert.strictEqual(parseFrontmatter('# Title\nname: x'), undefined);
    assert.strictEqual(parseFrontmatter('---\nname: x\n'), undefined);
    assert.deepStrictEqual(parseFrontmatter('﻿---\r\nname: x\r\n---\r\nbody')?.data, { name: 'x' });
  });
});

suite('Agent kit: skills', () => {
  suiteTeardown(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

  test('each folder with a valid SKILL.md is a skill with every file, digested; the rest are skipped with a reason', async () => {
    const root = kit({
      'modding/SKILL.md': '---\nname: modding\ndescription: How bigFS reads a mod\nmetadata:\n  bigfs-kit: "1"\n---\nSteps.\n',
      'modding/references/load-order.md': 'Load order.\n',
      'modding/.hidden': 'never served',
      'wrong-name/SKILL.md': '---\nname: other\ndescription: Named after another folder\n---\n',
      'no-description/SKILL.md': '---\nname: no-description\n---\n',
      'Upper/SKILL.md': '---\nname: Upper\ndescription: Capitals\n---\n',
      'no-skill/README.md': 'no SKILL.md here',
      'no-frontmatter/SKILL.md': '# Title only\n',
    });
    const warnings: string[] = [];
    const skills = await loadSkills(root, (message) => warnings.push(message));

    assert.deepStrictEqual(skills.map(({ name }) => name), ['modding']);
    assert.strictEqual(warnings.length, 5);
    assert.ok(warnings.some((warning) => /wrong-name: its frontmatter name must equal the folder name/.test(warning)), warnings.join('\n'));
    assert.ok(warnings.some((warning) => /no-description: its frontmatter description/.test(warning)));
    assert.ok(warnings.some((warning) => /no-skill: it has no SKILL\.md/.test(warning)));

    const [skill] = skills;
    const described = describeSkill(skill);

    assert.strictEqual(described.uri, 'skill://modding/SKILL.md');
    assert.deepStrictEqual(described.frontmatter, { name: 'modding', description: 'How bigFS reads a mod', metadata: { 'bigfs-kit': '1' } });
    assert.deepStrictEqual(described.resources.map(({ uri }) => uri), ['skill://modding/SKILL.md', 'skill://modding/references/load-order.md']);
    for (const resource of described.resources) {
      const file = findSkillFile(skills, resource.uri)!;
      const contents = formatSkillContents(file) as { text: string };
      const bytes = Buffer.from(contents.text, 'utf8');

      assert.strictEqual(resource.digest, `sha256:${createHash('sha256').update(bytes).digest('hex')}`);
      assert.strictEqual(resource.size, bytes.length);
    }
    assert.deepStrictEqual(listSkillResources(skills), [
      { uri: 'skill://modding/SKILL.md', name: 'modding', description: 'How bigFS reads a mod', mimeType: 'text/markdown', size: skill.files[0].bytes.byteLength },
    ]);
  });

  test('text keeps a byte order mark and bytes that are not UTF-8 are served as base64, so digests hold', async () => {
    const root = kit({
      'bom/SKILL.md': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('---\nname: bom\ndescription: With a mark\n---\n', 'utf8')]),
      'bom/data.bin': Buffer.from([0xff, 0xfe, 0x00, 0x01]),
    });
    const skills = await loadSkills(root);
    const text = formatSkillContents(findSkillFile(skills, 'skill://bom/SKILL.md')!) as { text: string };
    const blob = formatSkillContents(findSkillFile(skills, 'skill://bom/data.bin')!) as { blob: string };

    assert.strictEqual(Buffer.from(text.text, 'utf8').length, skills[0].files[0].bytes.byteLength);
    assert.deepStrictEqual([...Buffer.from(blob.blob, 'base64')], [0xff, 0xfe, 0x00, 0x01]);
  });

  test('a missing folder has no skills and no prompts', async () => {
    assert.deepStrictEqual(await loadSkills(path.join(tmpdir(), 'bigfs-no-such-kit', 'skills')), []);
    assert.deepStrictEqual(await loadPrompts(path.join(tmpdir(), 'bigfs-no-such-kit', 'prompts')), []);
  });
});

suite('Agent kit: prompts', () => {
  test('each .md file with frontmatter is a prompt; a broken or second file of a name is skipped', async () => {
    const root = kit({
      'b-debug.md': '---\nname: debug-mod\ndescription: Find a bug\narguments:\n  - name: problem\n    description: What goes wrong\n    required: true\n  - name: bad name\n---\nDebug {{problem}}. {{unknown}} stays.\n',
      'a-package.md': '---\ndescription: Package the mod\n---\nPackage it.\n',
      'c-again.md': '---\nname: debug-mod\ndescription: Again\n---\n',
      'd-none.md': 'No frontmatter.\n',
      'e-nodescription.md': '---\nname: quiet\n---\n',
      'notes.txt': '---\nname: txt\ndescription: Not markdown\n---\n',
    });
    const warnings: string[] = [];
    const prompts = await loadPrompts(root, (message) => warnings.push(message));

    assert.deepStrictEqual(prompts.map(({ name }) => name), ['a-package', 'debug-mod']);
    assert.deepStrictEqual(prompts[1].arguments, [{ name: 'problem', description: 'What goes wrong', required: true }]);
    assert.strictEqual(warnings.length, 3);
    assert.deepStrictEqual(renderPrompt(prompts[1], { problem: 'a missing unit' }), {
      description: 'Find a bug',
      messages: [{ role: 'user', content: { type: 'text', text: 'Debug a missing unit. {{unknown}} stays.' } }],
    });
    assert.strictEqual(renderPrompt(prompts[1], {}), 'Prompt debug-mod needs the argument problem');
    assert.strictEqual(renderPrompt(prompts[1], { problem: 3 }), 'Argument problem must be text');
  });

  test('the prompts shipped in the agent kit all load and name only tools of the catalogue', async () => {
    const shipped = path.resolve(__dirname, '..', '..', '..', 'assets', 'agentKit', 'prompts');
    const warnings: string[] = [];
    const prompts = await loadPrompts(shipped, (message) => warnings.push(message));

    assert.deepStrictEqual(warnings, []);
    assert.deepStrictEqual(prompts.map(({ name }) => name).sort(), ['add-unit', 'add-upgrade', 'fix-problem', 'new-hero', 'package-mod', 'review-mod']);
    for (const prompt of prompts) {
      for (const name of prompt.body.match(/bigfs_\w+/g) ?? []) {
        assert.ok(AGENT_TOOL_CATALOGUE.some((tool) => tool.name === name), `${prompt.name} names ${name}`);
      }
      for (const placeholder of prompt.body.match(/\{\{\s*([\w-]+)\s*\}\}/g) ?? []) {
        assert.ok(prompt.arguments.some(({ name }) => placeholder.includes(name)), `${prompt.name}: ${placeholder}`);
      }
    }
  });
});
