import * as assert from 'assert';
import { createHash } from 'crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { createServer, request } from 'http';
import type { IncomingMessage, ServerResponse } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import * as path from 'path';
import { Readable } from 'stream';
import {
  createAgentRequestListener,
  MCP_HANDSHAKE_VERSIONS,
  startAgentServer,
} from '../../node/agentServer';
import type { AgentServerOptions } from '../../node/agentServer';
import type { AgentTool, AgentToolContext, PlannedChanges } from '../../services/agentTools/agentTool';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import { answerMcpRequest, describeAnnotations, INSTRUCTIONS } from '../../services/agentTools/answerMcpRequest';
import type { AgentKit, McpServerInfo } from '../../services/agentTools/answerMcpRequest';
import { loadPrompts } from '../../services/agentTools/mcpPrompts';
import { loadSkills } from '../../services/agentTools/mcpSkills';
import { rotateAgentServerToken, startKeptAgentServer } from '../../services/agentTools/startKeptAgentServer';
import { createFixtureContext } from './agentToolFixtures';

const TOKEN = 'session-token';
const ENVELOPE = '2026-07-28';

const kitFolder = mkdtempSync(path.join(tmpdir(), 'bigfs-kit-'));
const SKILL_TEXT = '---\nname: test-skill\ndescription: A skill for the server tests\n---\n# Steps\n\nCall bigfs_describeWorkspace first.\n';

mkdirSync(path.join(kitFolder, 'skills', 'test-skill', 'references'), { recursive: true });
writeFileSync(path.join(kitFolder, 'skills', 'test-skill', 'SKILL.md'), Buffer.from(SKILL_TEXT, 'utf8'));
writeFileSync(path.join(kitFolder, 'skills', 'test-skill', 'references', 'more.md'), Buffer.from('More detail.\n', 'utf8'));
mkdirSync(path.join(kitFolder, 'prompts'), { recursive: true });
writeFileSync(
  path.join(kitFolder, 'prompts', 'new-unit.md'),
  Buffer.from('---\nname: new-unit\ndescription: Add a unit\narguments:\n  - name: unit\n    description: What it is\n    required: true\n---\nAdd {{unit}} to the mod.\n', 'utf8'),
);

let kit: Promise<AgentKit> | undefined;
const loadKit = () =>
  (kit ??= Promise.all([loadSkills(path.join(kitFolder, 'skills')), loadPrompts(path.join(kitFolder, 'prompts'))]).then(([skills, prompts]) => ({ skills, prompts })));

let allowsWrites = false;

const createInfo = (overrides: Partial<McpServerInfo> = {}): McpServerInfo => ({
  tools: AGENT_TOOL_CATALOGUE,
  context: createFixtureContext(),
  version: '0.3.2',
  allowsWrites: () => allowsWrites,
  confirmsWrites: () => false,
  confirmWrite: async () => false,
  loadKit,
  ...overrides,
});

const answer: AgentServerOptions['answer'] = (message, call) => answerMcpRequest(message, createInfo(), call);

interface Answered {
  status: number;
  headers: Record<string, unknown>;
  body?: { result?: Record<string, unknown>; error?: { code: number; message: string; data?: Record<string, unknown> } };
}

const send = async (
  body: string | Buffer,
  headers: Record<string, string> = {},
  options: { method?: string; url?: string; maxBodyBytes?: number; answer?: AgentServerOptions['answer'] } = {},
): Promise<Answered> => {
  const incoming = Object.assign(Readable.from([Buffer.from(body)]), {
    method: options.method ?? 'POST',
    url: options.url ?? '/mcp',
    headers: { host: '127.0.0.1:4711', authorization: `Bearer ${TOKEN}`, ...headers },
  }) as unknown as IncomingMessage;
  let answered: Answered | undefined;
  const fake = {
    headersSent: false,
    destroyed: false,
    writableFinished: false,
    on: () => fake,
    writeHead(status: number, written: Record<string, unknown>) {
      answered = { status, headers: written };
      fake.headersSent = true;
    },
    end(text: string) {
      answered!.body = text ? JSON.parse(text) : undefined;
      fake.writableFinished = true;
    },
  };
  const response = fake as unknown as ServerResponse;

  await createAgentRequestListener({ token: TOKEN, answer: options.answer ?? answer, maxBodyBytes: options.maxBodyBytes })(incoming, response);
  return answered!;
};

const rpc = (method: string, params?: unknown, id: number | null = 1) =>
  JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) });

const envelope = (extra: Record<string, unknown> = {}) => ({
  _meta: { 'io.modelcontextprotocol/protocolVersion': ENVELOPE, 'io.modelcontextprotocol/clientCapabilities': {}, ...extra },
});

const sendEnveloped = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
  const name = typeof params.name === 'string' ? params.name : typeof params.uri === 'string' ? params.uri : undefined;

  return send(rpc(method, { ...params, ...envelope() }), {
    'mcp-protocol-version': ENVELOPE,
    'mcp-method': method,
    ...(name === undefined ? {} : { 'mcp-name': name }),
    ...headers,
  });
};

suite('Agent server: MCP messages', () => {
  test('initialize answers a version of its era, the capabilities and the server', async () => {
    const { status, body } = await send(rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }));

    assert.strictEqual(status, 200);
    assert.strictEqual(body?.result?.protocolVersion, '2025-06-18');
    assert.deepStrictEqual(Object.keys(body?.result?.capabilities as object), ['tools', 'resources', 'prompts', 'extensions']);
    assert.deepStrictEqual((body?.result?.capabilities as { extensions: unknown }).extensions, { 'io.modelcontextprotocol/skills': {} });
    assert.deepStrictEqual(body?.result?.serverInfo, { name: 'bigfs', title: 'bigFS', version: '0.3.2' });
    assert.strictEqual(body?.result?.instructions, INSTRUCTIONS);
    assert.strictEqual(body?.result?.resultType, undefined);

    assert.strictEqual((await send(rpc('initialize', { protocolVersion: ENVELOPE }))).body?.result?.protocolVersion, MCP_HANDSHAKE_VERSIONS[0]);
    assert.strictEqual((await send(rpc('initialize', { protocolVersion: '1999-01-01' }))).body?.result?.protocolVersion, MCP_HANDSHAKE_VERSIONS[0]);
  });

  test('the instructions name the workflow and the rules, within what clients keep', () => {
    assert.ok(INSTRUCTIONS.length <= 4096, `${INSTRUCTIONS.length}`);
    for (const name of INSTRUCTIONS.match(/bigfs_\w+/g) ?? []) {
      assert.ok(AGENT_TOOL_CATALOGUE.some((tool) => tool.name === name), name);
    }
    assert.match(INSTRUCTIONS, /never write into the game install/);
  });

  test('a notification is accepted with no body', async () => {
    const { status, body } = await send(rpc('notifications/initialized', undefined, null));

    assert.strictEqual(status, 202);
    assert.strictEqual(body, undefined);
  });

  test('tools/list is the read-only part of the catalogue, and the tools with reading calls, until writes are allowed', async () => {
    const list = async () => (await send(rpc('tools/list'))).body?.result?.tools as { name: string; annotations: unknown }[];
    const reading = await list();

    assert.deepStrictEqual(
      reading.map(({ name }) => name),
      AGENT_TOOL_CATALOGUE.filter((tool) => tool.isReadOnly || tool.isReadingCall).map(({ name }) => name),
    );

    allowsWrites = true;
    try {
      assert.deepStrictEqual((await list()).map(({ name }) => name), AGENT_TOOL_CATALOGUE.map(({ name }) => name));
    } finally {
      allowsWrites = false;
    }
  });

  test('each tool carries the hints of what it does: reads, keeps state, creates or changes files', async () => {
    allowsWrites = true;
    try {
      const listed = (await send(rpc('tools/list'))).body?.result?.tools as { name: string; annotations: unknown }[];

      for (const tool of AGENT_TOOL_CATALOGUE) {
        const expected =
          tool.name === 'bigfs_writeTargets' ? { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
          : tool.isReadOnly ? { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
          : { readOnlyHint: false, destructiveHint: tool.isDestructive ?? false, idempotentHint: false, openWorldHint: false };

        assert.deepStrictEqual(listed.find(({ name }) => name === tool.name)?.annotations, expected, tool.name);
        assert.deepStrictEqual(describeAnnotations(tool), expected, tool.name);
      }
      assert.strictEqual((listed.find(({ name }) => name === 'bigfs_newObject')?.annotations as { destructiveHint: boolean }).destructiveHint, true);
    } finally {
      allowsWrites = false;
    }
  });

  test('a tool that reads and writes is listed while writes are not allowed, and runs only its reading calls', async () => {
    const listed = await send(rpc('tools/list'));
    const names = (listed.body?.result?.tools as { name: string }[]).map(({ name }) => name);

    assert.ok(names.includes('bigfs_package'));
    assert.ok(!names.includes('bigfs_setStrings'));

    const planned = await send(rpc('tools/call', { name: 'bigfs_package', arguments: { action: 'plan' } }));

    assert.match((planned.body?.result?.content as { text: string }[])[0].text, /Package plan for MyMod/);

    const written = await send(rpc('tools/call', { name: 'bigfs_package', arguments: { action: 'write' } }));

    assert.match(written.body!.error!.message, /bigfs_package writes, and the user has not allowed/);
  });

  test('a picture a tool answers with goes out as MCP image content after the text', async () => {
    const picture: AgentTool = {
      ...AGENT_TOOL_CATALOGUE.find(({ name }) => name === 'bigfs_renderPreview')!,
      run: async () => ({ text: 'A picture', images: [{ mimeType: 'image/png', data: Uint8Array.from([1, 2, 3]) }] }),
    };
    const answered = (await answerMcpRequest(JSON.parse(rpc('tools/call', { name: picture.name, arguments: { name: 'x.tga' } })), createInfo({ tools: [picture] }))) as {
      result: { content: unknown[] };
    };

    assert.deepStrictEqual(answered.result.content, [
      { type: 'text', text: 'A picture' },
      { type: 'image', data: 'AQID', mimeType: 'image/png' },
    ]);
  });

  test('tools/call runs a tool and answers its text; a writing tool runs only once writes are allowed', async () => {
    const { body } = await send(rpc('tools/call', { name: 'bigfs_findDefinition', arguments: { name: 'Pikeman', folder: 'BFME II' } }));
    const content = body?.result?.content as { type: string; text: string }[];

    assert.strictEqual(content[0].type, 'text');
    assert.match(content[0].text, /winner {4}Object Pikeman .*\[BFME II › INI\.big\]/);
    assert.strictEqual(body?.result?.isError, false);

    const copy = rpc('tools/call', { name: 'bigfs_copyToMod', arguments: { paths: ['data/ini/weapon.ini'], dryRun: true } });
    const refused = await send(copy);

    assert.strictEqual(refused.body?.error?.code, -32602);
    assert.match(refused.body!.error!.message, /bigfs\.agentServer\.allowWrites/);

    allowsWrites = true;
    try {
      const planned = await send(copy);

      assert.match((planned.body?.result?.content as { text: string }[])[0].text, /^Dry run of/);
    } finally {
      allowsWrites = false;
    }

    const invalid = await send(rpc('tools/call', { name: 'bigfs_findDefinition', arguments: {} }));

    assert.strictEqual(invalid.body?.result?.isError, true);
  });

  test('an unknown method and a message that is not JSON-RPC are errors', async () => {
    assert.strictEqual((await send(rpc('sampling/createMessage'))).body?.error?.code, -32601);
    assert.strictEqual((await send(rpc('server/discover'))).body?.error?.code, -32601);
    assert.strictEqual((await send(JSON.stringify({ id: 1, method: 'ping' }))).body?.error?.code, -32600);
    assert.deepStrictEqual((await send(rpc('ping'))).body?.result, {});
  });
});

suite('Agent server: the envelope era (2026-07-28)', () => {
  test('server/discover answers the versions, capabilities and instructions with no initialize first', async () => {
    const { status, body } = await sendEnveloped('server/discover');

    assert.strictEqual(status, 200);
    assert.deepStrictEqual(body?.result?.supportedVersions, [ENVELOPE]);
    assert.strictEqual(body?.result?.resultType, 'complete');
    assert.strictEqual(body?.result?.ttlMs, 0);
    assert.strictEqual(body?.result?.cacheScope, 'private');
    assert.strictEqual(body?.result?.instructions, INSTRUCTIONS);
    assert.deepStrictEqual((body?.result?.capabilities as { extensions: unknown }).extensions, { 'io.modelcontextprotocol/skills': {} });
    assert.deepStrictEqual((body?.result?._meta as Record<string, unknown>)['io.modelcontextprotocol/serverInfo'], { name: 'bigfs', version: '0.3.2' });
  });

  test('a tool call and a list need no session; lists say how long they keep', async () => {
    const list = await sendEnveloped('tools/list');

    assert.strictEqual(list.body?.result?.resultType, 'complete');
    assert.strictEqual(list.body?.result?.ttlMs, 0);
    assert.ok((list.body?.result?.tools as unknown[]).length > 0);

    const called = await sendEnveloped('tools/call', { name: 'bigfs_findDefinition', arguments: { name: 'Pikeman', folder: 'BFME II' } });

    assert.strictEqual(called.status, 200);
    assert.strictEqual(called.body?.result?.resultType, 'complete');
    assert.match((called.body?.result?.content as { text: string }[])[0].text, /winner {4}Object Pikeman/);
  });

  test('initialize, ping and an unknown method are not found there, with 404', async () => {
    for (const method of ['initialize', 'ping', 'logging/setLevel']) {
      const { status, body } = await sendEnveloped(method);

      assert.strictEqual(status, 404, method);
      assert.strictEqual(body?.error?.code, -32601, method);
    }
  });

  test('headers that disagree with the body, a missing header and a missing envelope are refused with 400', async () => {
    const mismatch = async (headers: Record<string, string>, params: Record<string, unknown> = {}) => {
      const { status, body } = await sendEnveloped('tools/call', { name: 'bigfs_describeWorkspace', arguments: {}, ...params }, headers);

      assert.strictEqual(status, 400, JSON.stringify(headers));
      return body?.error;
    };

    assert.strictEqual((await mismatch({ 'mcp-method': 'tools/list' }))?.code, -32020);
    assert.strictEqual((await mismatch({ 'mcp-name': 'bigfs_findDefinition' }))?.code, -32020);
    assert.strictEqual((await mismatch({ 'mcp-protocol-version': '2025-11-25' }))?.code, -32020);
    assert.strictEqual(
      (await sendEnveloped('tools/call', { name: 'bigfs_describeWorkspace', arguments: {} }, { 'mcp-name': `=?base64?${Buffer.from('bigfs_describeWorkspace').toString('base64')}?=` })).status,
      200,
    );

    const missingName = await send(rpc('tools/call', { name: 'bigfs_describeWorkspace', ...envelope() }), { 'mcp-protocol-version': ENVELOPE, 'mcp-method': 'tools/call' });

    assert.deepStrictEqual([missingName.status, missingName.body?.error?.code], [400, -32020]);

    const missingMethod = await send(rpc('tools/list', envelope()), { 'mcp-protocol-version': ENVELOPE });

    assert.deepStrictEqual([missingMethod.status, missingMethod.body?.error?.code], [400, -32020]);

    const noCapabilities = await send(rpc('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': ENVELOPE } }), { 'mcp-protocol-version': ENVELOPE, 'mcp-method': 'tools/list' });

    assert.deepStrictEqual([noCapabilities.status, noCapabilities.body?.error?.code], [400, -32602]);

    const noEnvelope = await send(rpc('tools/list'), { 'mcp-protocol-version': ENVELOPE });

    assert.deepStrictEqual([noEnvelope.status, noEnvelope.body?.error?.code], [400, -32602]);
  });

  test('a version the server does not speak is refused with the ones it does', async () => {
    const claimed = await send(rpc('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2099-01-01', 'io.modelcontextprotocol/clientCapabilities': {} } }));

    assert.deepStrictEqual([claimed.status, claimed.body?.error?.code], [400, -32022]);
    assert.deepStrictEqual(claimed.body?.error?.data, { supported: [ENVELOPE], requested: '2099-01-01' });

    const header = await send(rpc('ping'), { 'mcp-protocol-version': '1999-01-01' });

    assert.deepStrictEqual([header.status, header.body?.error?.code], [400, -32022]);
    assert.ok((header.body?.error?.data?.supported as string[]).includes(ENVELOPE));
  });
});

suite('Agent server: resources, prompts and skills', () => {
  test('resources/list names the workspace and each skill; the templates name the rest', async () => {
    const resources = (await send(rpc('resources/list'))).body?.result?.resources as { uri: string; name: string }[];

    assert.deepStrictEqual(resources.map(({ uri }) => uri), ['bigfs://workspace', 'skill://test-skill/SKILL.md']);

    const templates = (await send(rpc('resources/templates/list'))).body?.result?.resourceTemplates as { uriTemplate: string }[];

    assert.deepStrictEqual(templates.map(({ uriTemplate }) => uriTemplate), [
      'bigfs://definition/{kind}/{name}',
      'bigfs://object/{name}',
      'bigfs://schema/{block}',
      'bigfs://file/{+gamePath}',
    ]);
  });

  test('resources/read answers each uri with the text of the tool that answers it', async () => {
    const read = async (uri: string) => (await send(rpc('resources/read', { uri }))).body;
    const tool = async (name: string, args: unknown) =>
      ((await send(rpc('tools/call', { name, arguments: args }))).body?.result?.content as { text: string }[])[0].text;
    const text = (body: Answered['body']) => (body?.result?.contents as { text: string; uri: string }[])[0].text;

    assert.strictEqual(text(await read('bigfs://workspace')), await tool('bigfs_describeWorkspace', {}));
    assert.strictEqual(
      text(await read('bigfs://definition/Object/Pikeman?folder=BFME%20II')),
      await tool('bigfs_readDefinition', { kind: 'Object', name: 'Pikeman', folder: 'BFME II' }),
    );
    assert.strictEqual(text(await read('bigfs://schema/Object%20%3E%20ArmorSet')), await tool('bigfs_describeSchema', { block: 'Object > ArmorSet' }));
    assert.strictEqual(text(await read('bigfs://file/data/ini/weapon.ini')), await tool('bigfs_readGameFile', { path: 'data/ini/weapon.ini' }));
    assert.match(text(await read('bigfs://file/data/ini/weapon.ini')), /Weapon/);

    assert.strictEqual((await read('bigfs://nothing'))?.error?.code, -32602);
    assert.strictEqual((await read('bigfs://definition/Object/Pikeman?folder=Nowhere'))?.error?.code, -32602);
    assert.strictEqual(text(await read('bigfs://definition/Object/NoSuchObject')), await tool('bigfs_readDefinition', { kind: 'Object', name: 'NoSuchObject' }));
    assert.strictEqual((await read('skill://test-skill/missing.md'))?.error?.code, -32602);
  });

  test('skills/list gives each skill with digests and sizes of the very bytes resources/read serves', async () => {
    const listed = (await sendEnveloped('skills/list')).body?.result;
    const skills = listed?.skills as { uri: string; frontmatter: Record<string, unknown>; resources: { uri: string; digest: string; size: number }[] }[];

    assert.strictEqual(listed?.resultType, 'complete');
    assert.strictEqual(typeof listed?.ttlMs, 'number');
    assert.strictEqual(skills.length, 1);
    assert.strictEqual(skills[0].uri, 'skill://test-skill/SKILL.md');
    assert.deepStrictEqual(skills[0].frontmatter, { name: 'test-skill', description: 'A skill for the server tests' });
    assert.deepStrictEqual(skills[0].resources.map(({ uri }) => uri), ['skill://test-skill/SKILL.md', 'skill://test-skill/references/more.md']);

    for (const resource of skills[0].resources) {
      const served = ((await sendEnveloped('resources/read', { uri: resource.uri })).body?.result?.contents as { text: string }[])[0].text;
      const bytes = Buffer.from(served, 'utf8');

      assert.strictEqual(resource.size, bytes.length, resource.uri);
      assert.strictEqual(resource.digest, `sha256:${createHash('sha256').update(bytes).digest('hex')}`, resource.uri);
    }
    assert.strictEqual(
      ((await send(rpc('resources/read', { uri: 'skill://test-skill/SKILL.md' }))).body?.result?.contents as { text: string }[])[0].text,
      SKILL_TEXT,
    );

    const got = await sendEnveloped('skills/get', { uri: 'skill://test-skill/SKILL.md' });

    assert.deepStrictEqual((got.body?.result?.skill as { uri: string }).uri, 'skill://test-skill/SKILL.md');
    assert.strictEqual((await sendEnveloped('skills/get', { uri: 'skill://other/SKILL.md' })).body?.error?.code, -32602);
  });

  test('prompts/list names each prompt with its arguments; prompts/get fills them in', async () => {
    const prompts = (await send(rpc('prompts/list'))).body?.result?.prompts;

    assert.deepStrictEqual(prompts, [{ name: 'new-unit', description: 'Add a unit', arguments: [{ name: 'unit', description: 'What it is', required: true }] }]);

    const got = (await send(rpc('prompts/get', { name: 'new-unit', arguments: { unit: 'a pike troop' } }))).body?.result;

    assert.deepStrictEqual(got?.messages, [{ role: 'user', content: { type: 'text', text: 'Add a pike troop to the mod.' } }]);
    assert.strictEqual((await send(rpc('prompts/get', { name: 'new-unit' }))).body?.error?.code, -32602);
    assert.strictEqual((await send(rpc('prompts/get', { name: 'nothing' }))).body?.error?.code, -32602);
  });
});

const createRecordingTool = () => {
  const runs: unknown[] = [];
  const tool: AgentTool = {
    name: 'bigfs_testWrite',
    displayName: 'Test Write',
    toolReferenceName: 'bigfsTestWrite',
    userDescription: 'Writes for a test',
    modelDescription: 'Writes for a test',
    tags: [],
    inputSchema: { type: 'object', properties: { dryRun: { type: 'boolean' } }, additionalProperties: false },
    isReadOnly: false,
    narrowHint: '',
    describeInvocation: () => 'Writing',
    planChanges: async () => ({ title: 'Write one file', files: [{ path: '/games/mymod/data/ini/test.ini', change: 'create', after: 'Object Test\nEnd\n' }] }) as unknown as PlannedChanges,
    run: async (input) => {
      runs.push(input);
      return 'Wrote one file';
    },
  };

  return { tool, runs };
};

suite('Agent server: confirming writes in VS Code', () => {
  test('a real write waits for the user: their plan, then the run on Allow and nothing on Cancel', async () => {
    const { tool, runs } = createRecordingTool();
    const asked: PlannedChanges[] = [];
    let allows = false;
    const info = createInfo({
      tools: [tool],
      allowsWrites: () => true,
      confirmsWrites: () => true,
      confirmWrite: async (_tool, plan) => {
        asked.push(plan);
        return allows;
      },
    });
    const call = async (args: unknown) =>
      ((await answerMcpRequest(JSON.parse(rpc('tools/call', { name: tool.name, arguments: args })), info)) as { result: { content: { text: string }[]; isError: boolean } }).result;

    const refused = await call({});

    assert.strictEqual(refused.isError, true);
    assert.match(refused.content[0].text, /did not allow bigfs_testWrite in VS Code; nothing was written/);
    assert.deepStrictEqual(runs, []);
    assert.strictEqual(asked.length, 1);
    assert.strictEqual((asked[0].files[0] as { after?: string }).after, 'Object Test\nEnd\n');

    allows = true;

    const allowed = await call({});

    assert.deepStrictEqual([allowed.isError, allowed.content[0].text], [false, 'Wrote one file']);
    assert.deepStrictEqual(runs, [{}]);

    await call({ dryRun: true });
    assert.strictEqual(asked.length, 2);
    assert.deepStrictEqual(runs, [{}, { dryRun: true }]);
  });

  test('a write whose plan failed or refused runs nothing and asks no one, even when a second plan would succeed', async () => {
    const { tool, runs } = createRecordingTool();
    const planned = tool.planChanges!;
    let plans = 0;
    let asked = 0;
    const flaky: AgentTool = {
      ...tool,
      planChanges: async (...args) => {
        plans += 1;
        if (plans === 1) {
          throw new Error('the index is not ready');
        }
        return plans === 2 ? ({ title: 'Write', files: [], refusal: 'nothing to write' } as PlannedChanges) : planned(...args);
      },
    };
    const info = createInfo({
      tools: [flaky],
      allowsWrites: () => true,
      confirmsWrites: () => true,
      confirmWrite: async () => {
        asked += 1;
        return true;
      },
    });
    const call = async () =>
      ((await answerMcpRequest(JSON.parse(rpc('tools/call', { name: tool.name, arguments: {} })), info)) as { result: { content: { text: string }[]; isError: boolean } }).result;

    const failed = await call();
    const refused = await call();

    assert.deepStrictEqual([failed.isError, failed.content[0].text], [true, 'Nothing written: the index is not ready']);
    assert.deepStrictEqual([refused.isError, refused.content[0].text], [true, 'Nothing written: nothing to write']);
    assert.deepStrictEqual([asked, runs.length], [0, 0]);

    await call();
    assert.deepStrictEqual([asked, runs.length], [1, 1]);
  });

  test('with the client confirming, nothing is asked in VS Code', async () => {
    const { tool, runs } = createRecordingTool();
    let asked = 0;
    const info = createInfo({
      tools: [tool],
      allowsWrites: () => true,
      confirmsWrites: () => false,
      confirmWrite: async () => {
        asked += 1;
        return false;
      },
    });

    await answerMcpRequest(JSON.parse(rpc('tools/call', { name: tool.name, arguments: {} })), info);
    assert.deepStrictEqual([asked, runs.length], [0, 1]);
  });

  test('a call over MCP runs with its origin and a progress reporter in the context', async () => {
    let seen: AgentToolContext | undefined;
    const tool: AgentTool = {
      ...createRecordingTool().tool,
      isReadOnly: true,
      run: async (_input, context) => {
        seen = context;
        return 'ok';
      },
    };

    await answerMcpRequest(JSON.parse(rpc('tools/call', { name: tool.name, arguments: {} })), createInfo({ tools: [tool] }));
    assert.strictEqual(seen?.origin, 'mcp');
    assert.strictEqual(typeof seen?.reportProgress, 'function');
  });
});

const post = (
  port: number,
  body: string,
  headers: Record<string, string> = {},
  onData?: (text: string, abort: () => void) => void,
) =>
  new Promise<{ status: number; text: string; headers: Record<string, unknown> }>((resolve, reject) => {
    const sent = request(
      {
        host: '127.0.0.1',
        port,
        path: '/mcp',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKEN}`, ...headers },
      },
      (response) => {
        let text = '';

        response.on('data', (chunk: Buffer) => {
          text += chunk.toString();
          onData?.(text, () => {
            sent.destroy();
            resolve({ status: response.statusCode ?? 0, text, headers: response.headers });
          });
        });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text, headers: response.headers }));
        response.on('error', () => resolve({ status: response.statusCode ?? 0, text, headers: response.headers }));
      },
    );

    sent.on('error', (error) => (sent.destroyed ? undefined : reject(error)));
    sent.end(body);
  });

const waitUntil = async (condition: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 200 && !condition(); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(condition(), 'the condition never held');
};

suite('Agent server: the socket', () => {
  test('a request without the token, or with another, is refused with 401', async () => {
    assert.strictEqual((await send(rpc('ping'), { authorization: '' })).status, 401);
    assert.strictEqual((await send(rpc('ping'), { authorization: 'Bearer wrong' })).status, 401);
    assert.strictEqual((await send(rpc('ping'), { authorization: `Bearer ${TOKEN}x` })).status, 401);
  });

  test('a foreign origin or host is refused with 403; a loopback origin is answered', async () => {
    assert.strictEqual((await send(rpc('ping'), { origin: 'https://example.com' })).status, 403);
    assert.strictEqual((await send(rpc('ping'), { host: 'evil.example:4711' })).status, 403);
    assert.strictEqual((await send(rpc('ping'), { origin: 'http://localhost:3000' })).status, 200);
  });

  test('an oversized body, a batch, bad JSON, another method or path are refused', async () => {
    assert.strictEqual((await send(rpc('ping', { padding: 'x'.repeat(2000) }), {}, { maxBodyBytes: 1000 })).status, 413);
    assert.strictEqual((await send(`[${rpc('ping')}]`)).status, 400);
    assert.strictEqual((await send('{not json')).body?.error?.code, -32700);
    assert.strictEqual((await send('', {}, { method: 'GET' })).status, 405);
    assert.strictEqual((await send(rpc('ping'), {}, { url: '/other' })).status, 404);
  });

  test('a real loopback socket answers a session: initialize, tools/list, tools/call', async () => {
    const server = await startAgentServer({ token: TOKEN, answer });

    try {
      assert.match((await post(server.port, rpc('initialize', { protocolVersion: '2025-11-25' }))).text, /"protocolVersion":"2025-11-25"/);
      assert.match((await post(server.port, rpc('tools/list'))).text, /bigfs_describeSchema/);
      assert.match(
        (await post(server.port, rpc('tools/call', { name: 'bigfs_lookupString', arguments: { query: 'OBJECT:Pikeman' } }))).text,
        /OBJECT:Pikeman is missing in the loaded table; defined only in a replaced copy the game ignores:\\n {2}OBJECT:Pikeman = \\"Pikeman\\" {2}data\/lotr\.str:1 \[ROTWK › INI\.big\] {2}\(file replaced by data\/lotr\.str \[MyMod \(loose\)\]\)/,
      );
      assert.strictEqual((await post(server.port, rpc('ping'), { authorization: 'Bearer nope' })).status, 401);
    } finally {
      await server.close();
    }
  });

  test('a call waiting for the index says so on an SSE stream, and closing the stream cancels it', async () => {
    let cancelled = false;
    const context = createFixtureContext({ isIndexReady: () => false, whenIndexReady: () => new Promise<void>(() => undefined) });
    const server = await startAgentServer({
      token: TOKEN,
      answer: (message, call) => {
        call.signal.addEventListener('abort', () => (cancelled = true));
        return answerMcpRequest(message, createInfo({ context }), call);
      },
    });

    try {
      const body = rpc('tools/call', { name: 'bigfs_findDefinition', arguments: { name: 'Pikeman' }, _meta: { progressToken: 'p1' } });
      const answered = await post(server.port, body, {}, (text, abort) => {
        if (text.includes('notifications/progress')) {
          abort();
        }
      });

      assert.match(String(answered.headers['content-type']), /text\/event-stream/);

      const event = JSON.parse(/^data: (.*)$/m.exec(answered.text)![1]) as { method: string; params: { progressToken: string; progress: number; message: string } };

      assert.strictEqual(event.method, 'notifications/progress');
      assert.strictEqual(event.params.progressToken, 'p1');
      assert.strictEqual(event.params.progress, 1);
      assert.match(event.params.message, /^Waiting for the INI index to finish building/);
      await waitUntil(() => cancelled);
    } finally {
      await server.close();
    }
  });

  test('notifications/cancelled stops the call it names, which answers that it was cancelled', async () => {
    const context = createFixtureContext({ isIndexReady: () => false, whenIndexReady: () => new Promise<void>(() => undefined) });
    let running = 0;
    const server = await startAgentServer({
      token: TOKEN,
      answer: (message, call) => {
        running += 1;
        return answerMcpRequest(message, createInfo({ context }), call);
      },
    });

    try {
      const waiting = post(server.port, rpc('tools/call', { name: 'bigfs_findDefinition', arguments: { name: 'Pikeman' } }, 7));

      await waitUntil(() => running === 1);

      const cancel = await post(server.port, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 7 } }));
      const answered = JSON.parse((await waiting).text) as { result: { content: { text: string }[]; isError: boolean } };

      assert.strictEqual(cancel.status, 202);
      assert.deepStrictEqual([answered.result.content[0].text, answered.result.isError], ['Cancelled.', true]);
    } finally {
      await server.close();
    }
  });
});

const createStores = () => {
  const secrets = new Map<string, string>();
  const state = new Map<string, unknown>();

  return {
    secrets: { get: async (key: string) => secrets.get(key), store: async (key: string, value: string) => void secrets.set(key, value) },
    workspaceState: {
      get: <T>(key: string) => state.get(key) as T | undefined,
      update: async (key: string, value: unknown) => void state.set(key, value),
    },
  };
};

suite('Agent server: a stable endpoint', () => {
  test('a restart listens at the same port with the same token', async () => {
    const stores = createStores();
    const first = await startKeptAgentServer(stores as never, answer);

    await first.server.close();

    const second = await startKeptAgentServer(stores as never, answer);

    try {
      assert.strictEqual(second.server.port, first.server.port);
      assert.strictEqual(second.token, first.token);
      assert.match((await post(second.server.port, rpc('ping'), { authorization: `Bearer ${first.token}` })).text, /"result":\{\}/);
    } finally {
      await second.server.close();
    }
  });

  test('a port another program took is replaced and kept; a rotated token replaces the old one', async () => {
    const stores = createStores();
    const first = await startKeptAgentServer(stores as never, answer);

    await first.server.close();

    const squatter = createServer();

    await new Promise<void>((resolve) => squatter.listen(first.server.port, '127.0.0.1', resolve));
    try {
      const second = await startKeptAgentServer(stores as never, answer);

      await second.server.close();
      assert.notStrictEqual(second.server.port, (squatter.address() as AddressInfo).port);
      assert.strictEqual(stores.workspaceState.get('bigfs.agentServer.port'), second.server.port);
    } finally {
      await new Promise((resolve) => squatter.close(resolve));
    }

    const rotated = await rotateAgentServerToken(stores.secrets as never);
    const third = await startKeptAgentServer(stores as never, answer);

    try {
      assert.notStrictEqual(rotated, first.token);
      assert.strictEqual(third.token, rotated);
      assert.strictEqual((await post(third.server.port, rpc('ping'), { authorization: `Bearer ${first.token}` })).status, 401);
    } finally {
      await third.server.close();
    }
  });

  suiteTeardown(() => rmSync(kitFolder, { recursive: true, force: true }));
});
