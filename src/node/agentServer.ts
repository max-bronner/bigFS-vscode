import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { createServer } from 'http';
import type { IncomingMessage, Server, ServerResponse } from 'http';
import type { AddressInfo } from 'net';
import { describeError } from '../core/errors';
import { isRecord } from '../core/isRecord';

export const AGENT_SERVER_PATH = '/mcp';

const MAX_BODY_BYTES = 1 << 20;

export const MCP_HANDSHAKE_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

export const MCP_ENVELOPE_VERSIONS = ['2026-07-28'];

export const MCP_PROTOCOL_VERSIONS = [...MCP_ENVELOPE_VERSIONS, ...MCP_HANDSHAKE_VERSIONS];

export const PROTOCOL_VERSION_META = 'io.modelcontextprotocol/protocolVersion';
const CLIENT_CAPABILITIES_META = 'io.modelcontextprotocol/clientCapabilities';

const INVALID_REQUEST = -32600;
const INVALID_PARAMS = -32602;
const METHOD_NOT_FOUND = -32601;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_VERSION = -32022;

const NAME_HEADER_FIELDS: Readonly<Record<string, string>> = {
  'tools/call': 'name',
  'prompts/get': 'name',
  'resources/read': 'uri',
};

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export const isEnvelopeVersion = (version: string): boolean => version >= MCP_ENVELOPE_VERSIONS[MCP_ENVELOPE_VERSIONS.length - 1];

export interface AgentServerCall {
  protocolVersion?: string;
  signal: AbortSignal;
  notify?(notification: unknown): void;
}

export interface AgentServerOptions {
  token: string;
  answer(message: unknown, call: AgentServerCall): Promise<unknown>;
  maxBodyBytes?: number;
}

export interface RunningAgentServer {
  port: number;
  close(): Promise<void>;
}

export const createAgentServerToken = (): string => randomBytes(32).toString('base64url');

const isLoopbackHost = (host: string | undefined): boolean => {
  if (!host) {
    return false;
  }

  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];

  return LOOPBACK_HOSTS.has(name.toLowerCase());
};

const isLoopbackOrigin = (origin: string): boolean => {
  try {
    return LOOPBACK_HOSTS.has(new URL(origin).hostname.toLowerCase());
  } catch {
    return false;
  }
};

const hasToken = (header: string | undefined, token: string): boolean => {
  const given = /^Bearer\s+(\S+)$/i.exec(header ?? '')?.[1] ?? '';
  const digest = (text: string) => createHash('sha256').update(text).digest();

  return given.length > 0 && timingSafeEqual(digest(given), digest(token));
};

const send = (response: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void => {
  const text = body === undefined ? '' : JSON.stringify(body);

  response.writeHead(status, {
    ...headers,
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    'Content-Length': Buffer.byteLength(text),
  });
  response.end(text);
};

const rpcError = (code: number, message: string, id: unknown = null, data?: unknown) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message, ...(data === undefined ? {} : { data }) },
});

const readBody = (request: IncomingMessage, limit: number): Promise<Buffer | undefined> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;

    request.on('data', (chunk: Buffer) => {
      length += chunk.length;
      if (length > limit) {
        resolve(undefined);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });

const readHeader = (request: IncomingMessage, name: string): string | undefined => {
  const value = request.headers[name];

  return Array.isArray(value) ? value[0] : value;
};

const decodeNameHeader = (value: string): string | undefined => {
  const encoded = /^=\?base64\?(.*)\?=$/i.exec(value)?.[1];

  if (encoded === undefined) {
    return value;
  }
  return /^[A-Za-z0-9+/]*={0,2}$/.test(encoded) ? Buffer.from(encoded, 'base64').toString('utf8') : undefined;
};

const readMeta = (message: Record<string, unknown>): Record<string, unknown> | undefined => {
  const meta = isRecord(message.params) ? message.params._meta : undefined;

  return isRecord(meta) ? meta : undefined;
};

type Refusal = [number, ReturnType<typeof rpcError>];

const checkVersion = (request: IncomingMessage, message: Record<string, unknown>): Refusal | { version?: string } => {
  const { id, method } = message;
  const header = readHeader(request, 'mcp-protocol-version');
  const meta = readMeta(message);
  const claimed = meta?.[PROTOCOL_VERSION_META];
  const isRequest = id !== undefined && typeof method === 'string';

  if (claimed === undefined) {
    if (header !== undefined && !MCP_PROTOCOL_VERSIONS.includes(header)) {
      return [400, rpcError(UNSUPPORTED_VERSION, `Unsupported MCP protocol version ${header}`, id, { supported: MCP_PROTOCOL_VERSIONS, requested: header })];
    }
    if (header !== undefined && isEnvelopeVersion(header) && isRequest) {
      return [400, rpcError(INVALID_PARAMS, `params._meta must carry ${PROTOCOL_VERSION_META} and ${CLIENT_CAPABILITIES_META} under ${header}`, id)];
    }
    return { version: header };
  }
  if (typeof claimed !== 'string' || !MCP_ENVELOPE_VERSIONS.includes(claimed)) {
    return [400, rpcError(UNSUPPORTED_VERSION, `Unsupported MCP protocol version ${String(claimed)}`, id, { supported: MCP_ENVELOPE_VERSIONS, requested: claimed })];
  }
  if (header !== undefined && header !== claimed) {
    return [400, rpcError(HEADER_MISMATCH, `MCP-Protocol-Version ${header} does not match the request's ${claimed}`, id)];
  }

  const methodHeader = readHeader(request, 'mcp-method');

  if (methodHeader !== undefined && methodHeader !== method) {
    return [400, rpcError(HEADER_MISMATCH, `Mcp-Method ${methodHeader} does not match the request's ${String(method)}`, id)];
  }
  if (!isRequest) {
    return { version: claimed };
  }
  if (header === undefined || methodHeader === undefined) {
    return [400, rpcError(HEADER_MISMATCH, 'A request must send the MCP-Protocol-Version and Mcp-Method headers', id)];
  }

  const nameField = NAME_HEADER_FIELDS[method];
  const named = nameField && isRecord(message.params) ? message.params[nameField] : undefined;

  if (typeof named === 'string') {
    const nameHeader = readHeader(request, 'mcp-name');

    if (nameHeader === undefined || decodeNameHeader(nameHeader) !== named) {
      return [400, rpcError(HEADER_MISMATCH, `Mcp-Name must repeat params.${nameField}`, id)];
    }
  }
  if (!isRecord(meta?.[CLIENT_CAPABILITIES_META])) {
    return [400, rpcError(INVALID_PARAMS, `params._meta must carry ${CLIENT_CAPABILITIES_META}`, id)];
  }
  return { version: claimed };
};

export const createAgentRequestListener = ({ token, answer, maxBodyBytes = MAX_BODY_BYTES }: AgentServerOptions) => {
  const running = new Map<string, AbortController>();

  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    let isStreaming = false;

    try {
      const { headers } = request;

      if ((request.url ?? '').split('?')[0] !== AGENT_SERVER_PATH) {
        return send(response, 404);
      }
      if (!isLoopbackHost(headers.host) || (headers.origin !== undefined && !isLoopbackOrigin(headers.origin))) {
        return send(response, 403, rpcError(-32000, 'Only requests from this computer are answered'));
      }
      if (!hasToken(headers.authorization, token)) {
        return send(response, 401, rpcError(-32000, 'Missing or wrong bearer token'), { 'WWW-Authenticate': 'Bearer' });
      }
      if (request.method !== 'POST') {
        return send(response, 405, undefined, { Allow: 'POST' });
      }

      const body = await readBody(request, maxBodyBytes);

      if (!body) {
        return send(response, 413, rpcError(INVALID_REQUEST, `The request is larger than ${maxBodyBytes} bytes`));
      }

      let message: unknown;

      try {
        message = JSON.parse(body.toString('utf8'));
      } catch {
        return send(response, 400, rpcError(-32700, 'The body is not JSON'));
      }
      if (!isRecord(message)) {
        return send(response, 400, rpcError(INVALID_REQUEST, 'The body must be one JSON-RPC message'));
      }

      const checked = checkVersion(request, message);

      if (Array.isArray(checked)) {
        return send(response, checked[0], checked[1]);
      }
      if (message.method === 'notifications/cancelled' && isRecord(message.params)) {
        running.get(JSON.stringify(message.params.requestId))?.abort();
      }

      const controller = new AbortController();
      const key = message.id === undefined || message.method === undefined ? undefined : JSON.stringify(message.id);
      const progressToken = readMeta(message)?.progressToken;
      const takesStream = /\btext\/event-stream\b/.test(readHeader(request, 'accept') ?? '');
      const writeEvent = (event: unknown) => {
        if (!isStreaming) {
          response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
          isStreaming = true;
        }
        response.write(`event: message\ndata: ${JSON.stringify(event)}\n\n`);
      };

      response.on('close', () => {
        if (!response.writableFinished) {
          controller.abort();
        }
      });
      if (key !== undefined) {
        running.set(key, controller);
      }

      let reply: unknown;

      try {
        reply = await answer(message, {
          protocolVersion: checked.version,
          signal: controller.signal,
          notify:
            takesStream && progressToken !== undefined
              ? (notification) => {
                  if (!controller.signal.aborted) {
                    writeEvent(notification);
                  }
                }
              : undefined,
        });
      } finally {
        if (key !== undefined && running.get(key) === controller) {
          running.delete(key);
        }
      }

      if (response.destroyed) {
        return;
      }
      if (isStreaming) {
        if (reply !== undefined) {
          writeEvent(reply);
        }
        response.end();
        return;
      }

      const error = isRecord(reply) && isRecord(reply.error) ? reply.error : undefined;
      const isUnknownMethod = checked.version !== undefined && isEnvelopeVersion(checked.version) && error?.code === METHOD_NOT_FOUND;

      return reply === undefined ? send(response, 202) : send(response, isUnknownMethod ? 404 : 200, reply);
    } catch (error) {
      if (isStreaming) {
        response.end();
      } else if (!response.headersSent) {
        send(response, 500, rpcError(-32603, describeError(error)));
      }
    }
  };
};

const listen = (server: Server, port: number): Promise<void> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

export const startAgentServer = async (options: AgentServerOptions, port = 0): Promise<RunningAgentServer> => {
  const listener = createAgentRequestListener(options);
  const server = createServer((request, response) => void listener(request, response));

  try {
    await listen(server, port);
  } catch (error) {
    if (port === 0) {
      throw error;
    }
    await listen(server, 0);
  }

  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((closed) => {
        server.closeAllConnections();
        server.close(() => closed());
      }),
  };
};
