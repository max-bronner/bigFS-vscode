import * as assert from 'assert';
import { request } from 'http';
import type { IncomingMessage, ServerResponse } from 'http';
import { Readable } from 'stream';
import {
  createAgentRequestListener,
  MCP_PROTOCOL_VERSIONS,
  startAgentServer,
} from '../../node/agentServer';
import { AGENT_TOOL_CATALOGUE } from '../../services/agentTools/agentToolCatalogue';
import { answerMcpRequest } from '../../services/agentTools/answerMcpRequest';
import { createFixtureContext } from './agentToolFixtures';

const TOKEN = 'session-token';

let allowsWrites = false;

const answer = (message: unknown) =>
  answerMcpRequest(message, {
    tools: AGENT_TOOL_CATALOGUE,
    context: createFixtureContext(),
    protocolVersions: MCP_PROTOCOL_VERSIONS,
    version: '0.3.2',
    allowsWrites: () => allowsWrites,
  });

interface Answered {
  status: number;
  headers: Record<string, unknown>;
  body?: { result?: Record<string, unknown>; error?: { code: number; message: string } };
}

const send = async (
  body: string | Buffer,
  headers: Record<string, string> = {},
  options: { method?: string; url?: string; maxBodyBytes?: number } = {},
): Promise<Answered> => {
  const incoming = Object.assign(Readable.from([Buffer.from(body)]), {
    method: options.method ?? 'POST',
    url: options.url ?? '/mcp',
    headers: { host: '127.0.0.1:4711', authorization: `Bearer ${TOKEN}`, ...headers },
  }) as unknown as IncomingMessage;
  let answered: Answered | undefined;
  const fake = {
    headersSent: false,
    writeHead(status: number, written: Record<string, unknown>) {
      answered = { status, headers: written };
      fake.headersSent = true;
    },
    end(text: string) {
      answered!.body = text ? JSON.parse(text) : undefined;
    },
  };
  const response = fake as unknown as ServerResponse;

  await createAgentRequestListener({ token: TOKEN, answer, maxBodyBytes: options.maxBodyBytes })(incoming, response);
  return answered!;
};

const rpc = (method: string, params?: unknown, id: number | null = 1) =>
  JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) });

suite('Agent server: MCP messages', () => {
  test('initialize answers the version asked for, the tools capability and the server', async () => {
    const { status, body } = await send(rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }));

    assert.strictEqual(status, 200);
    assert.strictEqual(body?.result?.protocolVersion, '2025-06-18');
    assert.deepStrictEqual(body?.result?.capabilities, { tools: { listChanged: false } });
    assert.deepStrictEqual(body?.result?.serverInfo, { name: 'bigfs', title: 'bigFS', version: '0.3.2' });

    const unknown = await send(rpc('initialize', { protocolVersion: '1999-01-01' }));

    assert.strictEqual(unknown.body?.result?.protocolVersion, MCP_PROTOCOL_VERSIONS[0]);
  });

  test('a notification is accepted with no body', async () => {
    const { status, body } = await send(rpc('notifications/initialized', undefined, null));

    assert.strictEqual(status, 202);
    assert.strictEqual(body, undefined);
  });

  test('tools/list is the read-only part of the catalogue until writes are allowed, each with its hints', async () => {
    const list = async () => (await send(rpc('tools/list'))).body?.result?.tools as { name: string; annotations: unknown }[];
    const reading = await list();

    assert.deepStrictEqual(
      reading.map(({ name }) => name),
      AGENT_TOOL_CATALOGUE.filter((tool) => tool.isReadOnly).map(({ name }) => name),
    );
    assert.deepStrictEqual(reading[1].annotations, { readOnlyHint: true, idempotentHint: true, openWorldHint: false });

    allowsWrites = true;
    try {
      const every = await list();

      assert.deepStrictEqual(every.map(({ name }) => name), AGENT_TOOL_CATALOGUE.map(({ name }) => name));
      assert.deepStrictEqual(every.find(({ name }) => name === 'bigfs_copyToMod')?.annotations, {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      });
      assert.strictEqual((every.find(({ name }) => name === 'bigfs_newObject')?.annotations as { destructiveHint: boolean }).destructiveHint, true);
    } finally {
      allowsWrites = false;
    }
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
    assert.strictEqual((await send(rpc('resources/list'))).body?.error?.code, -32601);
    assert.strictEqual((await send(JSON.stringify({ id: 1, method: 'ping' }))).body?.error?.code, -32600);
    assert.deepStrictEqual((await send(rpc('ping'))).body?.result, {});
  });
});

suite('Agent server: the door', () => {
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

  test('an oversized body, a batch, bad JSON, another method, path or version are refused', async () => {
    assert.strictEqual((await send(rpc('ping', { padding: 'x'.repeat(2000) }), {}, { maxBodyBytes: 1000 })).status, 413);
    assert.strictEqual((await send(`[${rpc('ping')}]`)).status, 400);
    assert.strictEqual((await send('{not json')).body?.error?.code, -32700);
    assert.strictEqual((await send('', {}, { method: 'GET' })).status, 405);
    assert.strictEqual((await send(rpc('ping'), {}, { url: '/other' })).status, 404);
    assert.strictEqual((await send(rpc('ping'), { 'mcp-protocol-version': '1999-01-01' })).status, 400);
  });

  test('a real loopback socket answers a session: initialize, tools/list, tools/call', async () => {
    const server = await startAgentServer({ token: TOKEN, answer });
    const post = (body: string, authorization = `Bearer ${TOKEN}`) =>
      new Promise<{ status: number; text: string }>((resolve, reject) => {
        const sent = request(
          {
            host: '127.0.0.1',
            port: server.port,
            path: '/mcp',
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', authorization },
          },
          (response) => {
            let text = '';

            response.on('data', (chunk: Buffer) => (text += chunk.toString()));
            response.on('end', () => resolve({ status: response.statusCode ?? 0, text }));
          },
        );

        sent.on('error', reject);
        sent.end(body);
      });

    try {
      assert.match((await post(rpc('initialize', { protocolVersion: '2025-11-25' }))).text, /"protocolVersion":"2025-11-25"/);
      assert.match((await post(rpc('tools/list'))).text, /bigfs_describeSchema/);
      assert.match(
        (await post(rpc('tools/call', { name: 'bigfs_lookupString', arguments: { query: 'OBJECT:Pikeman' } }))).text,
        /OBJECT:Pikeman is missing in the loaded table; defined only in a replaced copy the game ignores:\\n {2}OBJECT:Pikeman = \\"Pikeman\\" {2}data\/lotr\.str:1 \[ROTWK › INI\.big\] {2}\(file replaced by data\/lotr\.str \[MyMod \(loose\)\]\)/,
      );
      assert.strictEqual((await post(rpc('ping'), 'Bearer nope')).status, 401);
    } finally {
      await server.close();
    }
  });
});
