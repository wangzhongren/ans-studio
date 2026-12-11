// This entry point runs as Node with the bundled Electron executable.
import { request } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const identifier = { type: 'string', pattern: '^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255}$' };
const taskText = { type: 'string', minLength: 1, maxLength: 32_000 };
const lookup = { id: identifier, idType: { type: 'string', enum: ['taskId', 'requestId'] } };
const tools = [
  tool('ans_submit_task', 'Submit a requirement for the project authorized in ANS Studio. Reuse the same requestId for retries.',
    { requestId: identifier, requirement: taskText }),
  tool('ans_get_task_status', 'Get the current status, blocker, or pending desktop decision using an exact identifier.', lookup, true),
  tool('ans_revise_task', 'Submit a requirement revision for an existing task. Reuse the same requestId for retries.',
    { taskId: identifier, requestId: identifier, revision: taskText }),
  tool('ans_get_task_result', 'Get available verification evidence and the formal result after delivery using an exact identifier.', lookup, true),
];

function tool(name, description, properties, readOnlyHint = false) {
  return { name, description, inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
    annotations: { readOnlyHint, destructiveHint: false, idempotentHint: true, openWorldHint: false } };
}

const portText = process.env.ANS_MCP_PORT ?? '';
const port = /^[1-9]\d{0,4}$/.test(portText) ? Number(portText) : 0;
const token = process.env.ANS_MCP_TOKEN ?? '';
const validConfiguration = port > 0 && port <= 65535 && /^[A-Za-z0-9_-]{43}$/.test(token);
const unavailable = { ok: false, code: 'access-unavailable', message: 'Enable external AI access in ANS Studio and copy its current configuration.' };
const maxResponseBytes = 16 * 1024 * 1024;

function callDesktop(name, args) {
  if (!validConfiguration) return Promise.resolve(unavailable);
  const body = JSON.stringify({ name, arguments: args });
  if (Buffer.byteLength(body) > 256 * 1024) return Promise.resolve(invalidArguments);
  return new Promise(resolve => {
    const call = request({ hostname: '127.0.0.1', port, method: 'POST', path: '/v1/task', agent: false,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
    response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > maxResponseBytes) {
          resolve({ ok: false, code: 'result-too-large', message: 'The result exceeds the MCP response limit. View the complete result in ANS Studio.' });
          response.destroy();
        }
        else chunks.push(chunk);
      });
      response.on('error', () => resolve(unavailable));
      response.on('aborted', () => resolve(unavailable));
      response.on('end', () => {
        try {
          const reply = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(reply && typeof reply.ok === 'boolean' ? reply : unavailable);
        } catch { resolve(unavailable); }
      });
    });
    call.setTimeout(10_000, () => call.destroy());
    call.on('error', () => resolve(unavailable));
    call.end(body);
  });
}

const invalidArguments = { ok: false, code: 'invalid-arguments', message: 'The requested task tool or its arguments are invalid.' };
const server = new Server({ name: 'ans-studio', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const value = tools.some(tool => tool.name === params.name) && params.arguments
    ? await callDesktop(params.name, params.arguments) : invalidArguments;
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, ...(value.ok ? {} : { isError: true }) };
});
await server.connect(new StdioServerTransport());
