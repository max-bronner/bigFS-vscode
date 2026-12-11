import * as assert from 'assert';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { LanguageModelTool } from 'vscode';
import type { AgentTool } from '../../services/agentTools/agentTool';
import { AGENT_TOOL_CATALOGUE, RESERVED_TOOL_NAMES } from '../../services/agentTools/agentToolCatalogue';
import { createFixtureContext, makeToken, makeUri } from './agentToolFixtures';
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

  test('a write\'s confirmation shows the diff of every text file it changes', async () => {
    const { registered } = registerAll();
    const prepared = await registered.get('bigfs_editIni')!.prepareInvocation!(
      { input: { edits: [{ action: 'setFields', name: 'Pikeman', path: 'Body', fields: { MaxHealth: '300' } }] } },
      makeToken(),
    );
    const message = (prepared?.confirmationMessages?.message as { value: string }).value;

    assert.match(message, /- change `\/games\/mymod\/data\/ini\/object\/pikeman\.ini`\n\n```diff\n@@ -6,5 \+6,5 @@\n[\s\S]*\n- {4}MaxHealth = 150\n\+ {4}MaxHealth = 300\n[\s\S]*```/);
  });

  test('while the index loads, the progress line says so', async () => {
    const registered = new Map<string, LanguageModelTool<unknown>>();

    registerLanguageModelTools(
      { registerTool: (name, tool) => (registered.set(name, tool as LanguageModelTool<unknown>), { dispose: () => undefined }) },
      AGENT_TOOL_CATALOGUE,
      createFixtureContext({ isIndexReady: () => false }),
    );
    assert.deepStrictEqual(await registered.get('bigfs_findDefinition')!.prepareInvocation!({ input: { name: 'Pikeman' } }, makeToken()), {
      invocationMessage: 'Finding Pikeman (the INI index is still loading)',
    });
  });

  test('a refused call throws with the text the model reads, as VS Code asks', async () => {
    const { registered } = registerAll();

    await assert.rejects(
      Promise.resolve(registered.get('bigfs_findDefinition')!.invoke({ input: { name: 'Pikeman', folder: 'Nope' }, toolInvocationToken: undefined }, makeToken())),
      /No folder is called "Nope"/,
    );
  });

  test('a call whose plan failed runs nothing, even when a second plan would succeed', async () => {
    const registered = new Map<string, LanguageModelTool<unknown>>();
    const runs: unknown[] = [];
    let plans = 0;
    const tool = {
      name: 'bigfs_testWrite',
      displayName: 'Test Write',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      isReadOnly: false,
      narrowHint: '',
      describeInvocation: () => 'Writing',
      planChanges: async () => {
        plans += 1;
        if (plans === 1) {
          throw new Error('the index is not ready');
        }
        return { title: 'Write', files: [] };
      },
      run: async (input: unknown) => {
        runs.push(input);
        return 'Wrote';
      },
    } as unknown as AgentTool;

    registerLanguageModelTools(
      { registerTool: (name, each) => (registered.set(name, each as LanguageModelTool<unknown>), { dispose: () => undefined }) },
      [tool],
      createFixtureContext(),
    );

    const lmTool = registered.get('bigfs_testWrite')!;
    const prepared = await lmTool.prepareInvocation!({ input: {} }, makeToken());

    assert.match((prepared?.confirmationMessages?.message as { value: string }).value, /^Nothing will be written: the index is not ready/);
    await assert.rejects(
      Promise.resolve(lmTool.invoke({ input: {}, toolInvocationToken: undefined }, makeToken())),
      /Nothing written: the index is not ready/,
    );
    assert.deepStrictEqual(runs, []);

    await lmTool.prepareInvocation!({ input: {} }, makeToken());
    await lmTool.invoke({ input: {}, toolInvocationToken: undefined }, makeToken());
    assert.deepStrictEqual(runs, [{}]);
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

suite('Agent tool names', () => {
  test('a reserved name leaves the reserved list once its tool is in the catalogue, and every name is a bigfs_ name', () => {
    const names = AGENT_TOOL_CATALOGUE.map(({ name }) => name);

    assert.deepStrictEqual(RESERVED_TOOL_NAMES.filter((name) => names.includes(name)), []);
    assert.deepStrictEqual([...names, ...RESERVED_TOOL_NAMES].filter((name) => !/^bigfs_[a-z][A-Za-z]+$/.test(name)), []);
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
        when: 'bigfs.hasArchives',
        inputSchema: JSON.parse(JSON.stringify(tool.inputSchema)),
      })),
    );
  });

  test('every tool is offered only where the scan found an archive, so a workspace without a game or mod pays no tokens for them', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const tools = manifest.contributes.languageModelTools as { name: string; when?: string }[];

    assert.deepStrictEqual(tools.filter(({ when }) => when !== 'bigfs.hasArchives').map(({ name }) => name), []);
    assert.match(readFileSync(join(ROOT, 'src', 'features', 'explorer', 'index.ts'), 'utf8'), /setContextKey\('hasArchives'/);
  });
});
