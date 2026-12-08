import * as assert from 'assert';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { LanguageModelTool } from 'vscode';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import { AGENT_GUIDES } from '../../services/agentTools/guideTools';
import { createFixtureContext, makeToken, makeUri } from './agentToolFixtures';
import { readSageIniSchemaFile } from './loadSageIniSchema';
import { requireWithVscode } from './requireWithVscode';

const ROOT = join(__dirname, '..', '..', '..');

const vscodeStub = {
  LanguageModelTextPart: class {
    constructor(public value: string) {}
  },
  LanguageModelToolResult: class {
    constructor(public content: unknown[]) {}
  },
  MarkdownString: class {
    value = '';
    appendText(text: string) {
      this.value += text;
      return this;
    }
    appendMarkdown(text: string) {
      this.value += text;
      return this;
    }
  },
};

/* eslint-disable @typescript-eslint/no-require-imports */
const { registerLanguageModelTools } = requireWithVscode(
  vscodeStub,
  () => require('../../features/agentTools/languageModelTools') as typeof import('../../features/agentTools/languageModelTools'),
);
/* eslint-enable @typescript-eslint/no-require-imports */

const registerAll = () => {
  const registered = new Map<string, LanguageModelTool<unknown>>();
  const context = createFixtureContext({
    runNewObject: async () => ({
      left: [],
      files: [{ uri: makeUri('file', '/games/mymod/data/ini/object/guard.ini'), change: 'create' }],
    }),
  });
  const disposables = registerLanguageModelTools(
    {
      registerTool: (name, tool) => {
        registered.set(name, tool as LanguageModelTool<unknown>);
        return { dispose: () => undefined };
      },
    },
    AGENT_TOOL_CATALOGUE,
    context,
  );

  return { registered, disposables };
};

suite('Agent tools in VS Code', () => {
  test('every catalogue tool is registered under its name', () => {
    const { registered, disposables } = registerAll();

    assert.deepStrictEqual([...registered.keys()], AGENT_TOOL_CATALOGUE.map(({ name }) => name));
    assert.strictEqual(disposables.length, AGENT_TOOL_CATALOGUE.length);
  });

  test('an editor without the language model API registers nothing', () => {
    assert.deepStrictEqual(registerLanguageModelTools(undefined, AGENT_TOOL_CATALOGUE, createFixtureContext()), []);
    assert.deepStrictEqual(registerLanguageModelTools({}, AGENT_TOOL_CATALOGUE, createFixtureContext()), []);
  });

  test('read tools and dry runs show a progress line and ask nothing; a real write confirms, naming every file', async () => {
    const { registered } = registerAll();
    const token = makeToken();
    const read = await registered.get('bigfs_findDefinition')!.prepareInvocation!({ input: { name: 'Pikeman' } }, token);

    assert.deepStrictEqual(read, { invocationMessage: 'Finding Pikeman' });

    const copy = await registered.get('bigfs_copyToMod')!.prepareInvocation!({ input: { paths: ['data/ini/weapon.ini'] } }, token);
    const created = await registered.get('bigfs_newObject')!.prepareInvocation!(
      { input: { source: 'Pikeman', name: 'Guard', mode: 'copy', text: 'Guard' } },
      token,
    );
    const message = (prepared: typeof copy) => (prepared?.confirmationMessages?.message as { value: string }).value;

    assert.strictEqual(copy?.confirmationMessages?.title, 'Copy data/ini/weapon.ini into MyMod');
    assert.match(message(copy), /- create `\/games\/mymod\/data\/ini\/weapon\.ini`/);
    assert.match(message(created), /- create `\/games\/mymod\/data\/ini\/object\/guard\.ini`/);

    const refused = await registered.get('bigfs_copyToMod')!.prepareInvocation!({ input: { paths: ['data/ini/weapon.ini'], target: 'ROTWK' } }, token);
    const dryRun = await registered.get('bigfs_copyToMod')!.prepareInvocation!({ input: { paths: ['data/ini/weapon.ini'], dryRun: true } }, token);

    assert.match(message(refused), /^Nothing will be written: No place to write is called "ROTWK"/);
    assert.strictEqual(dryRun?.confirmationMessages, undefined);
  });

  test('a refused call throws with the text the model reads, as VS Code asks', async () => {
    const { registered } = registerAll();

    await assert.rejects(
      Promise.resolve(registered.get('bigfs_findDefinition')!.invoke({ input: { name: 'Pikeman', folder: 'Nope' }, toolInvocationToken: undefined }, makeToken())),
      /No folder is called "Nope"/,
    );
  });

  test('a call answers with one text part, cut to the token budget', async () => {
    const { registered } = registerAll();
    const result = (await registered.get('bigfs_describeSchema')!.invoke(
      { input: {}, toolInvocationToken: undefined, tokenizationOptions: { tokenBudget: 400, countTokens: async () => 0 } },
      makeToken(),
    )) as unknown as { content: { value: string }[] };

    assert.strictEqual(result.content.length, 1);
    assert.match(result.content[0].value, /^INI grammar of rotwk/);
    assert.ok(result.content[0].value.length <= 1_200, `${result.content[0].value.length}`);
    assert.match(result.content[0].value, /… cut here: \d+ more lines not shown/);
  });
});

suite('Agent tools in package.json', () => {
  test('languageModelTools repeats the catalogue (node tools/run.mjs agentToolManifest --write), its texts shown to the user translated', () => {
    const read = (file: string) => JSON.parse(readFileSync(join(ROOT, file), 'utf8'));
    const manifest = read('package.json');
    const nls = read('package.nls.json') as Record<string, string>;
    const resolve = (text: string) => text.replace(/^%(.+)%$/, (_, key: string) => nls[key] ?? `missing ${key}`);
    const listed = (manifest.contributes.languageModelTools as Record<string, unknown>[]).map((entry) => ({
      ...entry,
      displayName: resolve(entry.displayName as string),
      userDescription: resolve(entry.userDescription as string),
    }));

    assert.ok((manifest.contributes.languageModelTools as { displayName: string }[]).every(({ displayName }) => /^%.+%$/.test(displayName)));
    assert.deepStrictEqual(
      listed,
      AGENT_TOOL_CATALOGUE.map((tool) => ({
        name: tool.name,
        displayName: tool.displayName,
        toolReferenceName: tool.toolReferenceName,
        canBeReferencedInPrompt: true,
        userDescription: tool.userDescription,
        modelDescription: tool.modelDescription,
        tags: [...tool.tags],
        inputSchema: JSON.parse(JSON.stringify(tool.inputSchema)),
      })),
    );
  });
});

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

suite('Agent guides', () => {
  const read = (topic: string) => readFileSync(join(ROOT, 'assets', 'agentGuides', `${topic}.md`), 'utf8');
  const quoted = (text: string) => [...text.matchAll(/`([^`]+)`/g)].map(([, inner]) => inner);

  test('every guide listed is shipped, and every shipped guide is listed', () => {
    const shipped = readdirSync(join(ROOT, 'assets', 'agentGuides')).map((name) => name.replace(/\.md$/, ''));

    assert.deepStrictEqual(shipped.sort(), AGENT_GUIDES.map(({ topic }) => topic).sort());
  });

  test('every block, module or field name a guide quotes is in the INI grammar', () => {
    const grammar = readGrammarNames();
    const unknown = AGENT_GUIDES.flatMap(({ topic }) =>
      quoted(read(topic))
        .filter((name) => /^[A-Z][A-Za-z0-9]*$/.test(name) && !grammar.has(name.toLowerCase()))
        .map((name) => `${topic}: ${name}`),
    );

    assert.deepStrictEqual(unknown, []);
  });

  test('every tool a guide names is in the catalogue', () => {
    const tools = new Set(AGENT_TOOL_CATALOGUE.map(({ name }) => name));
    const named = AGENT_GUIDES.flatMap(({ topic }) => [...read(topic).matchAll(/\bbigfs_\w+/g)].map(([name]) => `${topic}: ${name}`));

    assert.ok(named.length > 20, `${named.length}`);
    assert.deepStrictEqual(
      named.filter((entry) => !tools.has(entry.split(': ')[1])),
      [],
    );
  });
});
