'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../app/static/core.js');
const { validateBlock, previewBlock, inspectProject } = require('../tools/block-sdk.cjs');
const root = path.resolve(__dirname, '..');
const check = (title, apply) => { apply(); console.log('PASS', title); };
const prototype = require('../sdk/examples/request-workflow.json');
const example = Core.blockExamples[0];

check('Every SDK example agrees with the installed block library', () => {
  for (const def of Core.blockExamples) {
    const file = path.join(root, 'sdk', 'examples', def.id + '.pipeline-block.json');
    assert.deepEqual(validateBlock(JSON.parse(fs.readFileSync(file, 'utf8'))).definition, def);
  }
  assert.equal(inspectProject(prototype).pages[0].customBlocks, 3);
});

check('A port is projected onto the authored sloped contour', () => {
  const block = { ...example, outline: [[.1, 0], [.9, 0], [.7, 1], [.3, 1]], ports: { right: .75 } };
  const { ports } = validateBlock(block);
  const right = ports.find(p => p.id === 'right');
  assert.equal(right.y, .75);
  assert.ok(Math.abs(right.x - .75) < 1e-8);
  const n = { type: 'block', x: 50, y: 80, w: 200, h: 120, customBlock: block };
  assert.deepEqual(Core.endpoint(n, 'right'), { x: 200, y: 170, side: 'right' });
});

check('Validation rejects self-intersection, overlapping edges, and text area beyond a concave edge', () => {
  assert.throws(() => validateBlock({ ...example, outline: [[0, 0], [1, 1], [1, 0], [0, 1]] }), /пересекаются/);
  assert.throws(() => validateBlock({ ...example, outline: [[0, 0], [1, 0], [.5, 0], [1, 1], [0, 1]] }), /накладываются|пересекаются/);
  assert.throws(() => validateBlock({ ...example, outline: [[0, 0], [1, 0], [1, 1], [0, 1], [.39, .55]],
    textArea: [.25, .35, .50, .42] }), /область текста/i);
  assert.throws(() => validateBlock({ ...example, ports: { right: -1 } }), /Положение порта/);
  assert.throws(() => validateBlock({ ...example, type: ['block'] }), /Тип блока/);
});

check('Only declared properties can reach the renderer and preview text is escaped', () => {
  assert.throws(() => validateBlock({ ...example, style: { fill: 'url(https://example.test/a)' } }), /цвет/);
  assert.throws(() => validateBlock({ ...example, script: 'alert(1)' }), /неизвестное поле/);
  const svg = previewBlock({ ...example, name: '<имя>&', text: '<script> & "test"' });
  assert.match(svg, /&lt;имя&gt;&amp;/);
  assert.match(svg, /&lt;script&gt; &amp; &quot;test&quot;/);
  assert.doesNotMatch(svg, /<script>/);
});

check('Document validation checks for duplicate IDs and invalid embedded definitions', () => {
  const duplicate = Core.clone(prototype);
  duplicate.settings.blockLibrary.push(duplicate.settings.blockLibrary[0]);
  assert.throws(() => Core.normalizeV6(duplicate), /Повтор ID/);
  const invalid = Core.clone(prototype);
  invalid.pages[0].nodes.find(n => n.customBlock).customBlock.version = 2;
  assert.throws(() => Core.normalizeV6(invalid), /version 1/);
  const label = Core.convertNode(prototype.pages[0], 'ai', 'label').nodes.find(n => n.id === 'ai');
  assert.equal(label.customBlock, undefined);
});

check('Navigation inspection finds missing sheets, inline bindings and internal targets', () => {
  const project = Core.clone(prototype);
  const node = project.pages[0].nodes.find(n => n.id === 'call');
  node.processPage = 'lost-sheet';
  node.html = '<a data-open-material="lost-source">Материал</a>';
  node.materials = ['lost-source'];
  project.materials.push({ id: 'my-link', kind: 'page', title: 'Переход', target: { pageId: 'old-page' } });
  const { issues } = inspectProject(project);
  assert.deepEqual(issues.map(({ kind, targetId }) => [kind, targetId]), [
    ['sheet', 'lost-sheet'], ['source', 'lost-source'], ['target', 'old-page']
  ]);
});

const req = (id, method, params) => ({ jsonrpc: '2.0', id, method, params });
function communicate(requests) {
  const child = spawnSync(process.execPath, [path.join(root, 'tools', 'studio-mcp.cjs')], {
    input: requests.map(m => JSON.stringify(m)).join('\n') + '\n',
    encoding: 'utf8', timeout: 5000
  });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr, '');
  return child.stdout.trim().split('\n').map(line => JSON.parse(line));
}

check('The MCP legacy handshake discovers tools and runs the shared validator', () => {
  const [init, list, valid, invalid] = communicate([
    req(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }),
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    req(2, 'tools/list', {}),
    req(3, 'tools/call', { name: 'validate_block', arguments: { definition: example } }),
    req(4, 'tools/call', { name: 'validate_block', arguments: { definition: { ...example, size: { width: 0, height: 100 } } } })
  ]);
  assert.equal(init.result.protocolVersion, '2025-11-25');
  assert.equal(list.result.tools.length, 4);
  assert.deepEqual(valid.result.structuredContent, validateBlock(example));
  assert.equal(invalid.result.isError, true);
});

check('The MCP modern endpoint handles discovery and project inspection without a session', () => {
  const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
  const [discover, inspect, unsupported] = communicate([
    req(7, 'server/discover', { _meta: meta }),
    req(8, 'tools/call', { _meta: meta, name: 'inspect_project', arguments: { project: prototype } }),
    req(9, 'tools/list', { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '2030-01-01' } })
  ]);
  assert.deepEqual(discover.result.supportedVersions, ['2026-07-28']);
  assert.ok(discover.result._meta['io.modelcontextprotocol/serverInfo'].name);
  assert.equal(inspect.result.resultType, 'complete');
  assert.equal(inspect.result.structuredContent.pages.length, 2);
  assert.equal(unsupported.error.code, -32022);
});
