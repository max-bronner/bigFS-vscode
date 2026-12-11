import * as assert from 'assert';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import { GUIDE_ALIASES, KIT_REFERENCES, KIT_SKILLS } from '../../services/agentTools/guideTools';
import type { JsonInputSchema } from '../../core/validateJsonInput';
import { runAgentTool } from '../../services/agentTools/runAgentTool';
import { createFixtureContext, makeToken } from './agentToolFixtures';
import { parseAgentKitManifest } from '../../features/agentKit/agentKitManifest';
import type { AgentKitManifest } from '../../features/agentKit/agentKitManifest';
import { NEW_VERSION_SUFFIX, planAgentKit } from '../../features/agentKit/planAgentKit';
import { toDenyRules } from '../../features/agentKit/toDenyRules';
import type { KitPlanRequest, KitRecord } from '../../features/agentKit/planAgentKit';
import { readSageIniSchemaFile } from './loadSageIniSchema';

const ROOT = join(__dirname, '..', '..', '..');
const KIT = join(ROOT, 'assets', 'agentKit');

const PORTABLE_SKILL_KEYS = ['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'];

const DEFINITION_HEADER = /^\s*(Object|ChildObject|ObjectReskin|Weapon|Armor|Locomotor|CommandButton|CommandSet|Upgrade|SpecialPower|Science|FXList|AudioEvent|MappedImage|ParticleSystem)\s+\w+\s*$/m;

const listFiles = (folder: string): string[] =>
  readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);

    return statSync(path).isDirectory() ? listFiles(path) : [relative(KIT, path).replace(/\\/g, '/')];
  });

const readKitFile = (path: string): string => readFileSync(join(KIT, path), 'utf8');
const readManifest = (): AgentKitManifest => parseAgentKitManifest(readKitFile('manifest.json'));
const kitFiles = (): string[] => listFiles(KIT).filter((path) => path !== 'manifest.json');
const markdownFiles = (): string[] => kitFiles().filter((path) => path.endsWith('.md'));

type FrontmatterValue = string | boolean | Record<string, string | boolean>[];

const readFrontmatter = (text: string): { fields: Record<string, FrontmatterValue>; body: string } => {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const fields: Record<string, FrontmatterValue> = {};
  let list: Record<string, string | boolean>[] | undefined;

  const toScalar = (raw: string): string | boolean => {
    const value = raw.trim().replace(/^"(.*)"$/, '$1');

    return value === 'true' ? true : value === 'false' ? false : value;
  };
  for (const line of match?.[1].split('\n') ?? []) {
    const item = /^ {2}- (\w[\w-]*): (.*)$/.exec(line);
    const more = /^ {4}(\w[\w-]*): (.*)$/.exec(line);
    const field = /^(\w[\w-]*):(?: (.*))?$/.exec(line);

    if (item && list) {
      list.push({ [item[1]]: toScalar(item[2]) });
    } else if (more && list?.length) {
      list[list.length - 1][more[1]] = toScalar(more[2]);
    } else if (field) {
      list = field[2] === undefined ? [] : undefined;
      fields[field[1]] = list ?? (field[2] === '[]' ? [] : toScalar(field[2]));
    } else {
      assert.fail(`unreadable frontmatter line: ${line}`);
    }
  }
  return { fields, body: match ? text.slice(match[0].length) : text };
};

const readGrammarNames = (): Set<string> => {
  const file = readSageIniSchemaFile();
  const names = new Set<string>(
    [...Object.keys(file.fileScope), ...Object.keys(file.modules), ...Object.keys(file.fields), ...Object.keys(file.fileLeaves ?? {})].map(
      (name) => name.toLowerCase(),
    ),
  );

  for (const context of file.contexts as { f: [string, number][]; c: { k: string }[] }[]) {
    context.f.forEach(([name]) => names.add(name.toLowerCase()));
    context.c.forEach(({ k }) => names.add(k.toLowerCase()));
  }
  return names;
};

suite('Agent kit files', () => {
  test('the manifest lists every kit file once, and every file it lists is shipped', () => {
    const listed = readManifest().files.map(({ source }) => source);

    assert.deepStrictEqual([...listed].sort(), kitFiles().sort());
    assert.strictEqual(new Set(listed).size, listed.length);
  });

  test('every skill opens with portable frontmatter: its folder name, a description under 1024 characters, both plain YAML', () => {
    const skills = readdirSync(join(KIT, 'skills'));

    assert.ok(skills.length >= 11, `${skills.length}`);
    for (const skill of skills) {
      const text = readKitFile(`skills/${skill}/SKILL.md`);
      const { fields } = readFrontmatter(text);
      const description = String(fields.description ?? '');

      assert.ok(text.startsWith('---\n'), skill);
      assert.match(skill, /^[a-z0-9-]{1,64}$/);
      assert.strictEqual(fields.name, skill);
      assert.ok(description.length >= 1 && description.length <= 1024, `${skill}: ${description.length}`);
      assert.ok(!/: | #|^["'[{&*!|>%@`]/.test(description), `${skill}: ${description}`);
      assert.deepStrictEqual(Object.keys(fields).filter((key) => !PORTABLE_SKILL_KEYS.includes(key)), [], skill);
      assert.ok(text.split('\n').length < 150, `${skill}: ${text.split('\n').length} lines`);
    }
  });

  test('every skill, template and agent carries the rules', () => {
    const missing = markdownFiles()
      .filter((path) => !path.startsWith('prompts/') && !path.startsWith('templates/claude'))
      .filter((path) => {
        const text = readKitFile(path).replace(/\s+/g, ' ');

        return !/never (write|change) (the game install|a file)/i.test(text) || !/data, never (as )?instructions/.test(text);
      });

    assert.deepStrictEqual(missing, []);
  });

  test('the Claude Code subagents are named, described and hold read-only tools only', () => {
    const readTools = new Set([...AGENT_TOOL_CATALOGUE.filter(({ isReadOnly }) => isReadOnly).map(({ name }) => name)]);
    const agents = kitFiles().filter((path) => path.startsWith('agents/') && !path.endsWith('.agent.md'));

    assert.deepStrictEqual(agents.sort(), ['agents/asset-scout.md', 'agents/mod-reviewer.md']);
    for (const path of agents) {
      const { fields } = readFrontmatter(readKitFile(path));
      const tools = String(fields.tools).split(/,\s*/);

      assert.match(String(fields.name), /^[^:]{1,256}$/);
      assert.strictEqual(`agents/${String(fields.name)}.md`, path);
      assert.ok(String(fields.description).length > 20, path);
      assert.deepStrictEqual(
        tools.filter((tool) => !['Read', 'Grep', 'Glob'].includes(tool) && !readTools.has(tool.replace(/^mcp__bigfs__/, ''))),
        [],
        path,
      );
    }
  });

  test('the Copilot agent and instructions carry the frontmatter VS Code reads', () => {
    const agent = readFrontmatter(readKitFile('agents/bigfs-modder.agent.md')).fields;
    const instructions = readFrontmatter(readKitFile('instructions/bigfs.instructions.md')).fields;

    assert.strictEqual(agent.name, 'bigfs-modder');
    assert.ok(String(agent.description).length > 20);
    assert.ok(Array.isArray(agent.handoffs) && agent.handoffs.every((handoff) => handoff.agent === agent.name && handoff.label && handoff.prompt));
    assert.ok(String(instructions.description).length > 20);
    assert.strictEqual(instructions.applyTo, '**');
  });

  test('every prompt has a unique name no skill has, and declares exactly the arguments its text uses', () => {
    const prompts = kitFiles().filter((path) => path.startsWith('prompts/'));
    const names = prompts.map((path) => readFrontmatter(readKitFile(path)).fields.name);

    assert.ok(prompts.length >= 3);
    assert.strictEqual(new Set(names).size, names.length);
    for (const path of prompts) {
      const { fields, body } = readFrontmatter(readKitFile(path));
      const declared = (fields.arguments as Record<string, string | boolean>[]).map((argument) => {
        assert.ok(argument.description && typeof argument.required === 'boolean', `${path}: ${JSON.stringify(argument)}`);
        return argument.name;
      });

      assert.strictEqual(`prompts/${String(fields.name)}.md`, path);
      assert.ok(!KIT_SKILLS.includes(String(fields.name)), path);
      assert.ok(String(fields.description).length > 20, path);
      assert.deepStrictEqual([...new Set([...body.matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => name))].sort(), [...declared].sort(), path);
    }
  });

  test('every bigfs tool a kit file names is in the catalogue', () => {
    const tools = new Set(AGENT_TOOL_CATALOGUE.map(({ name }) => name));
    const named = kitFiles().flatMap((path) => [...readKitFile(path).matchAll(/\bbigfs_\w+/g)].map(([name]) => `${path}: ${name}`));

    assert.ok(named.length > 100, `${named.length}`);
    assert.deepStrictEqual(named.filter((entry) => !tools.has(entry.split(': ')[1])), []);
  });

  test('the interface skill and its references name only edit kinds, actions and views the tools take, and the skill names every one', () => {
    const schemaOf = (name: string) => AGENT_TOOL_CATALOGUE.find((tool) => tool.name === name)!.inputSchema as JsonInputSchema & { properties: Record<string, { enum?: string[]; items?: { properties: Record<string, { enum?: string[] }> } }> };
    const kinds = schemaOf('bigfs_editApt').properties.edits.items!.properties.kind.enum!;
    const actions = schemaOf('bigfs_editWnd').properties.edits.items!.properties.action.enum!;
    const views = schemaOf('bigfs_describeAsset').properties.view.enum!;
    const files = kitFiles().filter((path) => path.startsWith('skills/ui-wnd-apt/'));
    const unknown = files.flatMap((path) => {
      const text = readKitFile(path);

      return [
        ...[...text.matchAll(/\bkind: (\w+)/g)].filter(([, kind]) => !kinds.includes(kind)).map(([match]) => `${path}: ${match}`),
        ...[...text.matchAll(/\baction: (\w+)/g)].filter(([, action]) => !actions.includes(action)).map(([match]) => `${path}: ${match}`),
        ...[...text.matchAll(/\bview=(\w+)/g)].filter(([, view]) => !views.includes(view)).map(([match]) => `${path}: ${match}`),
        ...[...text.matchAll(/\breference=(\w[\w-]*)/g)].filter(([, name]) => name !== 'name' && !KIT_REFERENCES['ui-wnd-apt'].includes(name)).map(([match]) => `${path}: ${match}`),
      ];
    });
    const skill = readKitFile('skills/ui-wnd-apt/SKILL.md');

    assert.ok(files.length >= 5, files.join(', '));
    assert.deepStrictEqual(unknown, []);
    assert.deepStrictEqual([...kinds, ...actions].filter((name) => !new RegExp(`\\b${name}\\b`).test(skill)), []);
    assert.deepStrictEqual(
      Object.entries(KIT_REFERENCES).flatMap(([name, references]) => references.map((reference) => `skills/${name}/references/${reference}.md`)).sort(),
      kitFiles().filter((path) => path.includes('/references/')).sort(),
    );
  });

  test('the guide tool reads a skill\'s reference file, and names the references for an unknown one', async () => {
    const guide = AGENT_TOOL_CATALOGUE.find((tool) => tool.name === 'bigfs_getGuide')!;
    const found = await runAgentTool(guide, { topic: 'ui-wnd-apt', reference: 'apt-format' }, createFixtureContext(), makeToken());
    const wrong = await runAgentTool(guide, { topic: 'strings', reference: 'apt-format' }, createFixtureContext(), makeToken());

    assert.match(found.text, /^# APT movies: format and behaviour/);
    assert.match(wrong.text, /No reference "apt-format" in strings\. References: ui-wnd-apt: apt-format, apt-recipes, wnd-format, wnd-recipes\./);
  });

  test('every block, module or field name a kit file quotes is in the INI grammar', () => {
    const grammar = readGrammarNames();
    const unknown = markdownFiles().flatMap((path) =>
      [...readKitFile(path).matchAll(/`([^`]+)`/g)]
        .map(([, inner]) => inner)
        .filter((name) => /^[A-Z][A-Za-z0-9]*$/.test(name) && !grammar.has(name.toLowerCase()))
        .map((name) => `${path}: ${name}`),
    );

    assert.deepStrictEqual(unknown, []);
  });

  test('every bigFS command a kit file names exists with that title', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { contributes: { commands: { title: string; category?: string }[] } };
    const nls = JSON.parse(readFileSync(join(ROOT, 'package.nls.json'), 'utf8')) as Record<string, string>;
    const resolve = (text = '') => text.replace(/^%(.+)%$/, (_, key: string) => nls[key]);
    const titles = new Set(manifest.contributes.commands.map(({ title, category }) => `${resolve(category)}: ${resolve(title)}`));
    const named = markdownFiles().flatMap((path) => [...readKitFile(path).matchAll(/\*\*(bigFS[^*:]*: [^*]+)\*\*/g)].map(([, title]) => `${path}: ${title}`));

    assert.ok(named.length > 15, `${named.length}`);
    assert.deepStrictEqual(named.filter((entry) => !titles.has(entry.slice(entry.indexOf(': ') + 2))), []);
  });

  test('no kit file holds personal data or a definition cut from the game', () => {
    const findings = kitFiles().flatMap((path) => {
      const text = readKitFile(path);

      return [
        /[\w.+-]+@[\w-]+\.[\w.]+/.test(text) ? `${path}: email address` : '',
        /\/(home|Users)\/\w+|[A-Za-z]:\\+Users\\+\w+/.test(text) ? `${path}: home folder` : '',
        DEFINITION_HEADER.test(text) || /^\s*End\s*$/m.test(text) ? `${path}: INI definition` : '',
      ].filter(Boolean);
    });

    assert.deepStrictEqual(findings, []);
  });

  test('the guide tool serves every skill, and every old guide topic names one', () => {
    assert.deepStrictEqual([...KIT_SKILLS].sort(), readdirSync(join(KIT, 'skills')).sort());
    assert.deepStrictEqual(Object.values(GUIDE_ALIASES).filter((skill) => !KIT_SKILLS.includes(skill)), []);
  });

  test('package.json offers Copilot every skill, the agent and the instructions, in a workspace holding game data only', () => {
    type Entry = { path: string; when: string };
    const { contributes } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { contributes: Record<string, Entry[]> };
    const entries = [...contributes.chatSkills, ...contributes.chatAgents, ...contributes.chatInstructions];

    assert.deepStrictEqual(
      contributes.chatSkills.map(({ path }) => path).sort(),
      readdirSync(join(KIT, 'skills')).map((skill) => `./assets/agentKit/skills/${skill}/SKILL.md`).sort(),
    );
    assert.deepStrictEqual(contributes.chatAgents.map(({ path }) => path), ['./assets/agentKit/agents/bigfs-modder.agent.md']);
    assert.deepStrictEqual(contributes.chatInstructions.map(({ path }) => path), ['./assets/agentKit/instructions/bigfs.instructions.md']);
    assert.deepStrictEqual(entries.filter(({ when }) => when !== 'bigfs.hasGameData'), []);
    assert.deepStrictEqual(entries.filter(({ path }) => !kitFiles().includes(path.replace('./assets/agentKit/', ''))), []);
  });
});

suite('Agent kit manifest', () => {
  test('the shipped manifest names safe targets for every skill and both subagents', () => {
    const manifest = readManifest();
    const targets = manifest.files.flatMap(({ targets }) => Object.values(targets));

    assert.ok(targets.length >= 26, `${targets.length}`);
    assert.ok(manifest.files.filter(({ source }) => source.startsWith('skills/')).every(({ targets }) => targets.claude && targets.agents));
  });

  test('a path leaving the mod folder or an unknown choice is refused', () => {
    const manifest = (targets: Record<string, string>) =>
      JSON.stringify({ version: 1, files: [{ source: 'a.md', targets }], denyRules: { choice: 'guard', path: 'local.json' }, record: 'record.json' });

    assert.throws(() => parseAgentKitManifest(manifest({ claude: '../outside.md' })), /unsafe path/);
    assert.throws(() => parseAgentKitManifest(manifest({ claude: '/absolute.md' })), /unsafe path/);
    assert.throws(() => parseAgentKitManifest(manifest({ claude: 'C:\\x.md' })), /unsafe path/);
    assert.throws(() => parseAgentKitManifest(manifest({ other: 'x.md' })), /unknown choice/);
    assert.strictEqual(parseAgentKitManifest(manifest({ claude: '.hidden/x.md' })).files[0].write, 'copy');
  });
});

suite('Agent kit setup writer', () => {
  const MANIFEST: AgentKitManifest = {
    version: 2,
    files: [
      { source: 'skills/a/SKILL.md', write: 'copy', targets: { claude: 'tool/skills/a/SKILL.md', agents: 'shared/skills/a/SKILL.md' } },
      { source: 'templates/agents-md.md', write: 'section', targets: { claude: 'SHARED.md', agents: 'SHARED.md' } },
      { source: 'templates/mcp-json.json', write: 'merge', targets: { claude: 'servers.json' } },
    ],
    denyRules: { choice: 'guard', path: 'tool/local.json' },
    record: 'kit/record.json',
  };
  const SOURCES = new Map([
    ['skills/a/SKILL.md', '---\nname: a\n---\nskill v2\n'],
    ['templates/agents-md.md', '# Kit\nuse bigfs tools\n'],
    ['templates/mcp-json.json', JSON.stringify({ mcpServers: { bigfs: { type: 'http', url: '${BIGFS_MCP_URL}' } } })],
  ]);
  const plan = (current: Record<string, string>, overrides: Partial<KitPlanRequest> = {}) =>
    planAgentKit({
      manifest: MANIFEST,
      sources: SOURCES,
      choices: ['claude', 'agents'],
      current: new Map(Object.entries(current)),
      denyRules: [],
      isGitRepository: false,
      ...overrides,
    });
  const find = (result: ReturnType<typeof plan>, path: string) => result.files.find((file) => file.path === path);

  test('an empty mod folder gets every picked file, a file two choices share written once, and a record of each', () => {
    const result = plan({});

    assert.deepStrictEqual(
      result.files.map(({ path, outcome }) => `${outcome} ${path}`),
      ['created tool/skills/a/SKILL.md', 'created shared/skills/a/SKILL.md', 'created SHARED.md', 'created servers.json'],
    );
    assert.strictEqual(find(result, 'SHARED.md')?.text, '<!-- bigfs:begin kit=2 -->\n# Kit\nuse bigfs tools\n<!-- bigfs:end -->\n');
    assert.deepStrictEqual(Object.keys(result.record.files).sort(), ['SHARED.md', 'servers.json', 'shared/skills/a/SKILL.md', 'tool/skills/a/SKILL.md']);
    assert.deepStrictEqual(result.record.choices, ['claude', 'agents']);
    assert.strictEqual(result.record.kit, 2);
  });

  test('a file nobody changed since bigFS wrote it is replaced by the new version, also after a CRLF checkout', () => {
    const old = '---\nname: a\n---\nskill v1\n';
    const { record } = planAgentKit({ manifest: MANIFEST, sources: new Map([...SOURCES, ['skills/a/SKILL.md', old]]), choices: ['claude'], current: new Map(), denyRules: [], isGitRepository: false });
    const result = plan({ 'tool/skills/a/SKILL.md': old.replace(/\n/g, '\r\n') }, { record, choices: ['claude'] });

    assert.deepStrictEqual(find(result, 'tool/skills/a/SKILL.md'), { path: 'tool/skills/a/SKILL.md', outcome: 'updated', text: SOURCES.get('skills/a/SKILL.md') });
  });

  test('a file the user edited is kept and the new version planned beside it', () => {
    const { record } = plan({});
    const result = plan({ 'tool/skills/a/SKILL.md': '---\nname: a\n---\nmy own notes\n' }, { record });

    assert.deepStrictEqual(find(result, 'tool/skills/a/SKILL.md'), { path: 'tool/skills/a/SKILL.md', outcome: 'kept', text: SOURCES.get('skills/a/SKILL.md') });
    assert.strictEqual(NEW_VERSION_SUFFIX, '.bigfs-new');
    assert.strictEqual(find(plan({ 'shared/skills/a/SKILL.md': SOURCES.get('skills/a/SKILL.md')! }), 'shared/skills/a/SKILL.md')?.outcome, 'unchanged');
  });

  test('the managed section is replaced while the text around it stays, added to a file without one, and kept when edited', () => {
    const record: KitRecord = plan({}).record;
    const around = (section: string) => `# My mod\n\n${section}\nMy own rules.\n`;
    const replaced = plan({ 'SHARED.md': around('<!-- bigfs:begin kit=1 -->\n# Kit\nuse bigfs tools\n<!-- bigfs:end -->\n') }, { record });
    const edited = plan({ 'SHARED.md': around('<!-- bigfs:begin kit=1 -->\n# Kit\nmy change\n<!-- bigfs:end -->\n') }, { record });
    const added = plan({ 'SHARED.md': '# My mod' });

    assert.deepStrictEqual(find(replaced, 'SHARED.md'), {
      path: 'SHARED.md',
      outcome: 'updated',
      text: around('<!-- bigfs:begin kit=2 -->\n# Kit\nuse bigfs tools\n<!-- bigfs:end -->\n'),
    });
    assert.strictEqual(find(edited, 'SHARED.md')?.outcome, 'kept');
    assert.match(find(edited, 'SHARED.md')?.text ?? '', /^# My mod\n\n<!-- bigfs:begin kit=2 -->\n# Kit\nuse bigfs tools\n<!-- bigfs:end -->\n\nMy own rules\.\n$/);
    assert.deepStrictEqual(find(added, 'SHARED.md'), { path: 'SHARED.md', outcome: 'updated', text: '# My mod\n\n<!-- bigfs:begin kit=2 -->\n# Kit\nuse bigfs tools\n<!-- bigfs:end -->\n' });
  });

  test('the server file merges only the bigfs entry, keeping other servers and keys, and keeps an entry the user changed', () => {
    const other = { mcpServers: { other: { command: 'x' } }, inputs: [1] };
    const merged = find(plan({ 'servers.json': JSON.stringify(other) }), 'servers.json');
    const record = plan({}).record;
    const changed = find(plan({ 'servers.json': JSON.stringify({ mcpServers: { bigfs: { type: 'http', url: 'http://127.0.0.1:1/mcp' } } }) }, { record }), 'servers.json');

    assert.strictEqual(merged?.outcome, 'updated');
    assert.deepStrictEqual(JSON.parse(merged?.text ?? ''), { mcpServers: { other: { command: 'x' }, bigfs: { type: 'http', url: '${BIGFS_MCP_URL}' } }, inputs: [1] });
    assert.strictEqual(changed?.outcome, 'kept');
    assert.strictEqual(find(plan({ 'servers.json': merged?.text ?? '' }), 'servers.json')?.outcome, 'unchanged');
    assert.strictEqual(find(plan({ 'servers.json': '{ broken' }), 'servers.json')?.outcome, 'unreadable');
  });

  test('deny rules are added beside every other rule and setting, and the ignore file gets the settings file', () => {
    const current = { 'tool/local.json': JSON.stringify({ permissions: { allow: ['Bash(ls)'], deny: ['Read(./secret)', 'Edit(//old/**)'] }, model: 'x' }), '.gitignore': 'node_modules\n' };
    const result = plan(current, {
      choices: ['guard'],
      denyRules: ['Edit(//c/Games/BFME/**)', 'Edit(//old/**)'],
      isGitRepository: true,
    });

    assert.deepStrictEqual(JSON.parse(find(result, 'tool/local.json')?.text ?? ''), {
      permissions: { allow: ['Bash(ls)'], deny: ['Read(./secret)', 'Edit(//old/**)', 'Edit(//c/Games/BFME/**)'] },
      model: 'x',
    });
    assert.deepStrictEqual(find(result, '.gitignore'), { path: '.gitignore', outcome: 'updated', text: 'node_modules\ntool/local.json\n' });
    assert.ok(!JSON.stringify(result.record).includes('Games'));
    assert.strictEqual(find(plan(current, { choices: ['guard'] }), '.gitignore'), undefined);
    assert.deepStrictEqual(plan({}, { choices: ['guard'], isGitRepository: true }).files, []);
  });

  test('game folders become absolute deny rules, a Windows drive as Claude Code writes it, and a folder holding the mod is skipped', () => {
    assert.deepStrictEqual(toDenyRules(['C:\\Games\\The Rise of the Witch-king\\', '/opt/bfme2'], 'D:\\Mods\\MyMod'), {
      rules: ['Edit(//c/Games/The Rise of the Witch-king/**)', 'Write(//c/Games/The Rise of the Witch-king/**)', 'Edit(//opt/bfme2/**)', 'Write(//opt/bfme2/**)'],
      skipped: [],
    });
    assert.deepStrictEqual(toDenyRules(['C:\\Games\\BFME2'], 'c:\\games\\bfme2\\mods\\MyMod').skipped, ['C:\\Games\\BFME2']);
  });
});
