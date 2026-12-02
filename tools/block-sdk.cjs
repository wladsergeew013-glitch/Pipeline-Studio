'use strict';

const { readFileSync } = require('node:fs');
const Core = require('../app/static/core.js');

function validateBlock(value) {
  const { definition, textBox } = Core.validateBlockDefinition(value);
  const { width: w, height: h } = definition.size;
  const ports = Core.ports({ type: definition.type, customBlock: definition, w, h });
  return { definition, textBox, ports };
}

function previewBlock(value) {
  const { definition, textBox, ports } = validateBlock(value);
  const { width: w, height: h } = definition.size;
  const { fill, stroke, color } = { ...Core.defaultBlockStyle, ...definition.style };
  const points = definition.outline.map(([x, y]) => `${x * w},${y * h}`).join(' ');
  const [x, y, width, height] = textBox;
  const xml = text => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]);
  const marks = ports.map(p => `  <circle cx="${p.x * w}" cy="${p.y * h}" r="2.5" fill="#39826c"/>`).join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w + 16}" height="${h + 16}" viewBox="-8 -8 ${w + 16} ${h + 16}" role="img">
  <title>${xml(definition.name)}</title>
  <polygon points="${points}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>
  <rect x="${x * w}" y="${y * h}" width="${width * w}" height="${height * h}" fill="none" stroke="#8492b9" stroke-dasharray="4 3"/>
${marks}
  <text x="${(x + width / 2) * w}" y="${(y + height / 2) * h}" text-anchor="middle" dominant-baseline="central" fill="${color}" font-family="sans-serif" font-size="12">${xml((definition.text || definition.name).split(/\r?\n/, 1)[0].slice(0, 60))}</text>
</svg>`;
}

function inspectProject(project) {
  if (project?.format !== 'pipeline-studio' || !Array.isArray(project.pages) || !project.pages.length) {
    throw Error('Ожидается JSON проекта Pipeline Studio с листами');
  }
  const normalized = Core.normalizeV6(Core.clone(project));
  const materials = normalized.materials ?? [];
  const links = materials.filter(m => ['page', 'node', 'cell'].includes(m.kind));
  const issues = Core.navigationIssues(normalized);
  const pages = normalized.pages.map(pg => ({
    id: pg.id,
    title: pg.title,
    blocks: pg.nodes.length,
    connections: pg.edges.length,
    customBlocks: pg.nodes.filter(Core.customBlockData).length,
    groups: pg.nodes.filter(n => n.type === 'label').length
  }));
  return {
    title: normalized.title,
    pages,
    blockLibrary: (normalized.settings?.blockLibrary ?? []).map(({ id, name }) => ({ id, name })),
    resources: { internal: links.length, external: materials.length - links.length },
    issues
  };
}

function readInput(file = '-') {
  return JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8').replace(/^\uFEFF/, ''));
}

function cli([command, file, ...extra]) {
  if (extra.length) throw Error('Укажите один файл или передайте JSON через stdin');
  if (command === 'examples') {
    if (file) throw Error('Команда examples не принимает имя файла');
    return Core.blockExamples;
  }
  if (command === 'validate') return validateBlock(readInput(file));
  if (command === 'svg') return previewBlock(readInput(file));
  if (command === 'inspect') return inspectProject(readInput(file));
  throw Error('node tools/block-sdk.cjs <validate|svg|inspect> [файл.json|-]  ·  node tools/block-sdk.cjs examples');
}

if (require.main === module) {
  try {
    const result = cli(process.argv.slice(2));
    process.stdout.write((typeof result === 'string' ? result : JSON.stringify(result, null, 2)) + '\n');
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { validateBlock, previewBlock, inspectProject };
