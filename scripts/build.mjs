import assert from 'node:assert/strict';
import { cases } from '../test/assignment-audit.test.mjs';
import { blindInput, replyTemplate, initialAssessment } from './assess-assignments.mjs';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const personal = fs.existsSync('ieum-install.json');
const hosting = JSON.parse(fs.readFileSync('.openai/hosting.json', 'utf8'));
assert.equal(hosting.d1, 'DB');
assert.equal(hosting.r2, 'BUCKET');
assert.ok(hosting.capabilities.includes('mcp'));
if (personal) {
  const config = JSON.parse(fs.readFileSync('ieum-install.json', 'utf8'));
  assert.equal(config.project_id,hosting.project_id);
  assert.equal(config.kind,'ieum-personal/v1');
  assert.equal(new URL(config.origin).origin,config.origin);
  assert.ok(fs.readFileSync('worker/oauth.js','utf8').includes("'"+config.origin+"'"));
} else {
  execFileSync('python3',['scripts/package-installer.py'],{stdio:'inherit'});
}
execFileSync('python3', ['scripts/materials.py'], { stdio: 'inherit' });
const read = (p) => fs.readFileSync(p, 'utf8');
const dir = 'dist/server';
fs.mkdirSync(dir, { recursive: true });
fs.mkdirSync('dist/.openai', { recursive: true });
const prompts = JSON.parse(read('ui/prompts.json'));
const guide = JSON.parse(read('shared/guide.json'));
const { version } = JSON.parse(read('package.json'));
const roleSkills = {};
const skillZips = {};
for (const role of ['pickle', 'duet', 'muse', 'dots']) {
  const name = 'ieum-' + role;
  const source = read('skills/' + name + '/SKILL.md');
  const parts = /^---\nname: ([\w-]+)\ndescription: (".*")\n---\n([\s\S]+)$/.exec(source.replaceAll('\r\n', '\n'));
  assert.ok(parts && parts[1] === name, 'Invalid skill header for ' + name);
  const summary = JSON.parse(parts[2]);
  const instructions = parts[3].trim().replace(/^#{1,6} +/gm, '');
  assert.ok(summary.trim() && summary.length <= 90 && instructions, 'Invalid skill content for ' + name);
  const revision = createHash('sha256').update(source).update(version).digest('hex').slice(0, 12);
  roleSkills[role] = { role, name, version, revision, summary, instructions };
  skillZips['/skills/' + name + '.zip'] = fs.readFileSync('downloads/' + name + '.zip').toString('base64');
}
const page = read('ui/index.html').replace(
  '<!-- page-description -->',
  '<meta name="description" content="' +
    guide.description.replaceAll('&', '&amp;').replaceAll('"', '&quot;') +
    '">',
);
// Public, pre-reviewed hosted Claude client metadata, retrieved from
// https://claude.ai/oauth/mcp-oauth-client-metadata . Do not trust arbitrary client URLs.
const claudeDocument = JSON.parse(read('worker/claude-client.json'));
assert.equal(claudeDocument.client_id, 'https://claude.ai/oauth/mcp-oauth-client-metadata');
assert.deepEqual(claudeDocument.redirect_uris, ['https://claude.ai/api/mcp/auth_callback']);
assert.equal(claudeDocument.client_name, 'Claude');
assert.equal(claudeDocument.token_endpoint_auth_method, 'none');
assert(
  claudeDocument.response_types.includes('code') &&
    ['authorization_code', 'refresh_token'].every((k) => claudeDocument.grant_types.includes(k)),
);
const classifier = ['classify','plan','compose','documents','notice','hangul','presentation','poster','debate'].map(name=>read('shared/'+name+'.js')).join('\n;\n') + '\n';
const js =
  'const PERSONAL_INSTALL = '+JSON.stringify(personal)+';\n'+classifier +
  'const GUIDE = ' +
  JSON.stringify(guide) +
  ';\nconst PROMPTS = ' +
  JSON.stringify(prompts) +
  ';\n' +
  read('shared/pilot.mjs').replace('export const assessPilot', 'const assessPilot') + '\n;\n' +
  'const assignmentSamples='+JSON.stringify({cases,question:blindInput(),template:replyTemplate(),baseline:initialAssessment()})+';\n'+
  read('shared/assignment.mjs').replace('export const assignmentScore','const assignmentScore')+'\n;\n'+
  read('ui/assignment-check.js')+'\n;\n'+
  read('ui/pilot.js') + '\n;\n'+['debate-files','debate-handoff','debate-report','debate','automation','autonomy','auto-download','live','connection-check','app','pulse'].map(name=>read('ui/'+name+'.js')).join('\n;\n') + '\n;\n' + read('ui/compose.js') +
  (fs.existsSync('ui/files.js') ? '\n;\n' + read('ui/files.js') : '');
const assets = {
  '/style.css': ['text/css', read('ui/style.css')+'\n'+read('ui/compose.css')+'\n'+read('ui/debate.css')+'\n'+read('ui/debate-files.css')+'\n'+read('ui/debate-report.css')+'\n'+read('ui/debate-sources.css')+'\n'+read('ui/automation.css')+'\n'+read('ui/autonomy.css')+'\n'+read('ui/live.css')],
  '/app.js': ['text/javascript', js],
  '/setup.md': ['text/markdown', read('skills/ieum/references/setup.md')],
};
for (const url of ['/', '/room', '/guide', '/agent', '/demo']) assets[url] = ['text/html', page];
const result =
  'const installerZip=' + JSON.stringify(personal ? null : fs.readFileSync('downloads/ieum-install.zip').toString('base64')) + ';\n' +
  'const assets=' +
  JSON.stringify(assets) +
  ';\nconst prompts=' +
  JSON.stringify(prompts) +
  ';\nconst skillZip=' +
  JSON.stringify(fs.readFileSync('ui/skill.zip').toString('base64')) +
  ';\nconst roleSkills=' +
  JSON.stringify(roleSkills) +
  ';\nconst skillZips=' +
  JSON.stringify(skillZips) +
  ';\n' +
  classifier +
  read('shared/auto-docs.js')+'\n'+read('worker/index.js') +
  '\n' +
  read('worker/projects.js') + '\n' + read('worker/steps.js') + '\n' +
  read('worker/workflow.js') +
  '\n' +
  read('worker/coordination.js') +
  '\n' +
  read('worker/files.js') +
  '\n' +
  read('worker/extract.js') +
  '\n' +
  read('worker/drive.js') +
  '\n' +
  read('worker/recovery.js')+'\n'+read('worker/guidance.js')+'\n'+read('worker/live.js')+'\n'+read('worker/thread.js')+'\n'+read('worker/mcp-events.js')+'\n'+read('worker/rest-poll.js')+'\n'+read('worker/automation.js')+'\n'+read('worker/automation-queue.js')+'\n'+read('worker/debate.js')+'\n'+read('worker/debate-files.js')+'\n'+read('worker/debate-delivery.js')+'\n'+read('worker/duet-debate.js')+'\n'+read('worker/bridge.js') +
  '\nconst claudeDocument=' +
  JSON.stringify(claudeDocument) +
  ';\n' +
  read('worker/oauth.js') +
  '\n' +
  read('worker/muse.js')+'\n'+read('worker/metrics.js')+'\n'+read('worker/claude-wake.js')+'\n'+read('worker/autonomy.js');
fs.writeFileSync(dir + '/index.js', result);
fs.copyFileSync('.openai/hosting.json', 'dist/.openai/hosting.json');
fs.cpSync('drizzle', 'dist/drizzle', { recursive: true });
assert(typeof (await import('../dist/server/index.js')).default.fetch === 'function');
console.log('Worker ' + Buffer.byteLength(result) + ' bytes');
