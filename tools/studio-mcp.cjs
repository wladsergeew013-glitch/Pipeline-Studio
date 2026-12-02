'use strict';

const { createInterface } = require('node:readline');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const Core = require('../app/static/core.js');
const { validateBlock, previewBlock, inspectProject } = require('./block-sdk.cjs');
const { $schema, $defs, ...shape } = require('../sdk/block.schema.json');

const serverInfo = { name: 'pipeline-studio-sdk', version: readFileSync(join(__dirname, '../VERSION'), 'utf8').trim() };
const legacy = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const modern = '2026-07-28';
const versionKey = 'io.modelcontextprotocol/protocolVersion';
const capabilityKey = 'io.modelcontextprotocol/clientCapabilities';
const identityKey = 'io.modelcontextprotocol/serverInfo';
const capabilities = { tools: {} };
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const input = (properties, required) => ({ type: 'object', additionalProperties: false, properties, required });
const definitionInput = { $schema, $defs, ...input({ definition: shape }, ['definition']) };
const tools = new Map([
  ['list_block_examples', {
    description: 'List reusable Pipeline Studio block definitions for the SDK v1 format.',
    inputSchema: input({}, []),
    run: () => ({ examples: Core.blockExamples })
  }],
  ['validate_block', {
    description: 'Validate a Pipeline Studio block definition and resolve its text area and four ports.',
    inputSchema: definitionInput,
    run: ({ definition }) => validateBlock(definition)
  }],
  ['preview_block', {
    description: 'Generate an SVG preview of a declarative block with its text area and port marks.',
    inputSchema: definitionInput,
    run: ({ definition }) => ({ svg: previewBlock(definition) })
  }],
  ['inspect_project', {
    description: 'Inspect supplied Pipeline Studio project JSON and report sheets, custom blocks, broken navigation and missing material bindings.',
    inputSchema: input({ project: { type: 'object' } }, ['project']),
    run: ({ project }) => inspectProject(project)
  }]
]);
const descriptions = [...tools].map(([name, { description, inputSchema }]) => ({ name, description, inputSchema, annotations }));
const text = value => ({ type: 'text', text: value });
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const send = response => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...response }) + '\n');
const error = (id, code, message, data) => send({ id, error: { code, message, ...(data === undefined ? {} : { data }) } });

let negotiatedVersion = null;
const stream = createInterface({ input: process.stdin, crlfDelay: Infinity });
stream.on('line', line => {
  if (!line.trim()) return;
  if (line.length > 16 * 1024 * 1024) return error(null, -32600, 'Message exceeds 16 MiB');

  let message;
  try { message = JSON.parse(line); }
  catch { return error(null, -32700, 'Invalid JSON'); }

  if (!record(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return error(null, -32600, 'Invalid request');
  }
  if (!Object.hasOwn(message, 'id')) return;
  const { id, method, params = {} } = message;
  if (typeof id !== 'string' && !Number.isSafeInteger(id)) return error(null, -32600, 'Invalid request ID');
  if (!record(params)) return error(id, -32602, 'Invalid parameters');

  if (method === 'initialize') {
    negotiatedVersion = legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0];
    return send({ id, result: { protocolVersion: negotiatedVersion, capabilities, serverInfo } });
  }
  const metadata = params._meta;
  const isModern = method === 'server/discover' || !!metadata?.[versionKey];
  if (isModern) {
    if (!record(metadata) || typeof metadata[versionKey] !== 'string' || !record(metadata[capabilityKey])) {
      return error(id, -32602, 'Missing MCP protocol version or client capabilities');
    }
    if (metadata[versionKey] !== modern) {
      return error(id, -32022, 'Unsupported protocol version', { supported: [modern], requested: metadata[versionKey] });
    }
  } else if (!negotiatedVersion) {
    return error(id, -32602, 'Initialize the MCP connection first');
  }
  const result = payload => send({
    id, result: isModern ? { resultType: 'complete', ...payload, _meta: { [identityKey]: serverInfo } } : payload
  });

  if (method === 'server/discover') return result({ supportedVersions: [modern], capabilities });
  if (method === 'ping' && !isModern) return result({});
  if (method === 'tools/list') return result({ tools: descriptions });
  if (method !== 'tools/call') return error(id, -32601, 'Method not found');

  const call = tools.get(params.name), args = params.arguments ?? {};
  if (!call) return error(id, -32602, 'Unknown tool');
  if (!record(args)) return error(id, -32602, 'Expected tool arguments as an object');
  const keys = call.inputSchema.required;
  if (Object.keys(args).length !== keys.length || keys.some(key => !Object.hasOwn(args, key))) {
    return result({ isError: true, content: [text('Expected arguments: ' + (keys.join(', ') || '(none)'))] });
  }
  try {
    const data = call.run(args);
    const structured = isModern || legacy.indexOf(negotiatedVersion) <= 1;
    return result({ content: [text(JSON.stringify(data))], ...(structured ? { structuredContent: data } : {}) });
  } catch (issue) {
    return result({ isError: true, content: [text(issue.message)] });
  }
});
