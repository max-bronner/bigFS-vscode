import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { createServer } from 'http';
import type { IncomingMessage, ServerResponse } from 'http';
import type { AddressInfo } from 'net';
import { describeError } from '../core/errors';
import { isRecord } from '../core/isRecord';

export const AGENT_SERVER_PATH = '/mcp';

const MAX_BODY_BYTES = 1 << 20;

export const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export interface AgentServerOptions {
  token: string;
  answer(message: unknown): Promise<unknown>;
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

const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', id: null, error: { code, message } });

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

export const createAgentRequestListener =
  ({ token, answer, maxBodyBytes = MAX_BODY_BYTES }: AgentServerOptions) =>
  async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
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

      const version = headers['mcp-protocol-version'];

      if (typeof version === 'string' && !MCP_PROTOCOL_VERSIONS.includes(version)) {
        return send(response, 400, rpcError(-32600, `Unsupported MCP protocol version ${version}`));
      }

      const body = await readBody(request, maxBodyBytes);

      if (!body) {
        return send(response, 413, rpcError(-32600, `The request is larger than ${maxBodyBytes} bytes`));
      }

      let message: unknown;

      try {
        message = JSON.parse(body.toString('utf8'));
      } catch {
        return send(response, 400, rpcError(-32700, 'The body is not JSON'));
      }
      if (!isRecord(message)) {
        return send(response, 400, rpcError(-32600, 'The body must be one JSON-RPC message'));
      }

      const reply = await answer(message);

      return reply === undefined ? send(response, 202) : send(response, 200, reply);
    } catch (error) {
      if (!response.headersSent) {
        send(response, 500, rpcError(-32603, describeError(error)));
      }
    }
  };

export const startAgentServer = (options: AgentServerOptions): Promise<RunningAgentServer> =>
  new Promise((resolve, reject) => {
    const listener = createAgentRequestListener(options);
    const server = createServer((request, response) => void listener(request, response));

    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve({
        port: (server.address() as AddressInfo).port,
        close: () =>
          new Promise<void>((closed) => {
            server.closeAllConnections();
            server.close(() => closed());
          }),
      });
    });
  });
