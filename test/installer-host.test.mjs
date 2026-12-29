import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { provision } from '../skills/ieum-install/scripts/provision.mjs';
import { shortNames } from '../scripts/install-cloudflare.mjs';

const project_id = 'appgprj_' + 'a'.repeat(32);
const profile = { kind: 'ieum-personal/v1', title: '이음 · 내 AI 협업실', slug: 'ieum' };
const slugs = ['ieum', 'haru', 'sol', 'dal', 'bom27', 'ieum-haru274'];
const origin = 'https://' + profile.slug + '.example.chatgpt.site';
const directory = '/sites/' + profile.slug + '-' + project_id.slice(-6);
const archive = directory + '/release.tgz';
const commit_sha = 'b'.repeat(40);
const addressRelease = { project_id, commit_sha: 'c'.repeat(40), archive: directory + '-address/release.tgz' };

test('only the complete personal deployment provisions the database and file bucket', () => {
  const inspect = `
import json, runpy, sys
installer = runpy.run_path('skills/ieum-install/scripts/install.py')
for url in ('pending', sys.argv[2]):
    tree = installer['personalize'](sys.argv[1], url)
    print(json.dumps(json.loads(tree['.openai/hosting.json'])))
`;
  const output = execFileSync('python3', ['-X', 'utf8', '-I', '-B', '-c', inspect, project_id, origin], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
  });
  const [pending, installed] = output.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(pending, { project_id, d1: null, r2: null });
  assert.deepEqual(installed, { project_id, d1: 'DB', r2: 'BUCKET', capabilities: ['mcp'] });
});
const credential = { remote_url: 'https://source.example.invalid/repository', token: 'fixture-private-input' };
const owner = { account_user_id: 'fixture-owner', role: 'owner' };
const ownerPolicy = { allowed_account_user_ids: [owner.account_user_id], allowed_users: [owner] };
const ownerSite = {
  id: project_id,
  ...profile,
  description: '[' + profile.kind + ']',
  current_user_role: 'owner',
  access_mode: 'private',
  hosting_provider: 'cloudflare',
  expected_url: origin + '/',
  latest_version_number: 0,
};

// State survives a second provision() call. No shell, clock or network is involved.
function host({ site = null, split = false, addressUnknown = false, refuse = [] } = {}) {
  const calls = [], commands = [], inputs = [], progress = [];
  const state = { site, version: null, deployment: null };
  const at = () => 'https://' + (state.site?.slug || profile.slug) + '.example.chatgpt.site';
  const folder = () => { const x = state.site.slug; return '/sites/' + x + (x.includes('-') ? '' : '-' + project_id.slice(-6)); };
  const save = (payload) => {
    const number = ++state.site.latest_version_number;
    const file_count = payload.archive === addressRelease.archive ? 2 : 8;
    state.previous=state.version;
    state.version = { project_id, id: 'v' + number, archive_storage: { file_count } };
    return state.version;
  };
  const deploy = () => {
    const id = 'd' + state.site.latest_version_number;
    state.version.deployment_id = id;
    state.deployment = { project_id, id, status: 'pending' };
    return state.deployment;
  };
  const api = {
    list_sites: () => ({ items: state.site ? [state.site] : [] }),
    create_site: (args) => {
      if (refuse.length) return refuse.shift()(state, args);
      state.site = { ...ownerSite, ...args };
      state.site.expected_url = at() + '/';
      if (addressUnknown) delete state.site.expected_url;
      return { ...state.site, source_repository_credential: credential };
    },
    get_site: ({ include_mcp_connection }) => {
      const info = { ...state.site };
      if (!include_mcp_connection) delete info.mcp_connection;
      return info;
    },
    create_source_repository_write_credential: () => credential,
    save_site_version: save,
    deploy_private_site_version: deploy,
    save_version_and_deploy_private: (payload) => { save(payload); return deploy(); },
    list_site_versions: () => ({ items: [state.version,state.previous].filter(Boolean) }),
    get_deployment_status: () => {
      state.site.current_live_url = at();
      if (state.version.archive_storage.file_count !== 2)
        state.site.mcp_connection = { mcp_url: at() + '/mcp', plugin_id: 'fixture-plugin' };
      state.deployment = { ...state.deployment, status: 'succeeded', url: at() };
      return state.deployment;
    },
    read_database_overview: () => ({
      selected_binding_name: 'DB',
      tables: ['ieum_job', 'ieum_link', 'ieum_duet_oauth', 'ieum_muse_work',
        'ieum_monitor', 'ieum_file', 'ieum_upload', 'ieum_drive', 'ieum_onedrive','ieum_project','ieum_revision','ieum_event','ieum_approval','ieum_artifact','ieum_project_check','ieum_step_read','ieum_debate','ieum_debate_file','ieum_checkin',
          'ieum_attention','ieum_live','ieum_comment','ieum_file_read','ieum_guidance','ieum_dots_subscription','ieum_dots_delivery','ieum_automation_window',
          'ieum_progress','ieum_cycle','ieum_policy','ieum_auto_output','ieum_claude_wake','ieum_claude_delivery','ieum_rest_poll','ieum_rest_native',
          'ieum_connect_client','ieum_connect_grant','ieum_dots_cloud','ieum_plan_request','ieum_connect_pair',
          'ieum_connect_device','ieum_connect_command','ieum_connect_run','ieum_autorun','ieum_autorun_log',
          'ieum_deliverable','ieum_deliverable_upload','ieum_social','ieum_content_rule','ieum_content','ieum_post','ieum_post_image','ieum_post_target','ieum_route_test','ieum_manage','ieum_note_field','ieum_knowledge','ieum_knowledge_use'],
    }),
  };
  if (split) delete api.save_version_and_deploy_private;
  const success = (data) => ({ exit_code: 0, output: JSON.stringify(data) + '\n' });
  const tools = {
    exec_command: async (args) => {
      commands.push(args);
      if (args.cmd.includes("'preflight'")) return success({ kind: profile.kind, title: profile.title, slugs });
      if (args.cmd.includes("'prepare'")) {
        state.pendingAddress = args.cmd.includes("'--origin' 'pending'");
        const target = state.pendingAddress ? 'pending' : at();
        const dir = folder() + (state.pendingAddress ? '-address' : '');
        assert.ok(args.cmd.includes("'--origin' '" + target + "'"));
        assert.ok(args.cmd.includes("'--directory' '" + dir + "'"));
        return success({ project_id, origin: target, archive: dir + '/release.tgz', passed: 1 });
      }
      assert.equal(args.tty, true);
      assert.equal(args.workdir, folder() + (state.pendingAddress ? '-address' : ''));
      const helper = args.cmd.startsWith("'node'");
      const output = helper ? 'Ready for Site workflow JSON on stdin' : 'Ready for private Site input';
      return { session_id: 17, output };
    },
    write_stdin: async ({ session_id, chars }) => {
      assert.equal(session_id, 17);
      inputs.push(JSON.parse(chars));
      return success({ project_id, commit_sha: state.pendingAddress ? addressRelease.commit_sha : commit_sha });
    },
  };
  for (const op of Object.keys(api)) {
    tools['mcp__codex_apps__sites_' + op] = async (args) => {
      calls.push([op, args]);
      const result = api[op](args);
      if (result?.isError) return result;
      return op === 'list_sites'
        ? { content: [{ type: 'text', text: JSON.stringify(result) }] }
        : { structuredContent: result };
    };
  }
  const run = (extra = {}) => provision({
    tools, skillDir: '/skills/ieum-install', sitesDir: '/sites',
    pause: async () => {}, progress: (event) => progress.push(event), ...extra,
  });
  const argsFor = (name) => calls.filter(([op]) => op === name).map(([, args]) => args);
  return { run, argsFor, api, tools, state, calls, commands, inputs, progress };
}

test('first install creates one owner Site and rerunning only reads the live installation', async () => {
  const h = host();
  const result = await h.run({ workflowPath: '/helpers/workflow.mjs' });
  assert.equal(result.mode, 'installed');
  assert.equal(result.room, origin + '/room');
  assert.equal(result.mcp, origin + '/mcp');
  assert.equal(result.schema_verified, true);
  assert.deepEqual(h.argsFor('list_sites'), [{ role: 'owner', limit: 50 }]);
  const [created] = h.argsFor('create_site');
  assert.equal(created.creation_intent, 'user_requested');
  assert.equal(created.slug, profile.slug);
  assert.ok(created.description.includes('[' + profile.kind + ']'));
  assert.deepEqual(h.argsFor('save_version_and_deploy_private'), [{ project_id, commit_sha, archive }]);
  assert.deepEqual(h.argsFor('get_deployment_status'), [{ project_id, deployment_id: 'd1' }]);
  assert.deepEqual(h.inputs, [{ credential, commands: [], archivePath: archive }]);
  assert.ok(!JSON.stringify([h.commands, h.calls, h.progress, result]).includes(credential.token));

  h.calls.length = h.commands.length = 0;
  assert.equal((await h.run()).mode, 'existing');
  assert.equal(h.commands.length, 0);
  assert.ok(h.calls.every(([op]) => ['list_sites', 'get_site', 'list_site_versions', 'read_database_overview'].includes(op)));
});

test('no second install or schema verification claim when file tables are missing', async () => {
  const h = host();
  const overview = h.api.read_database_overview();
  h.api.read_database_overview = () => ({ ...overview, tables: overview.tables.filter((t) => t !== 'ieum_file') });
  assert.equal((await h.run()).schema_verified, false);
  assert.equal((await h.run()).mode, 'existing');
  assert.equal(h.argsFor('create_site').length, 1);
  assert.equal(h.argsFor('save_version_and_deploy_private').length, 1);
});

test('a previous installation missing project tables is reused but not certified as upgraded',async () => {
  const h=host();
  const overview=h.api.read_database_overview();
  h.api.read_database_overview=()=>({...overview,tables:overview.tables.filter(t=>t!=='ieum_approval')});
  assert.equal((await h.run()).schema_verified,false);
  assert.equal((await h.run()).mode,'existing');
  assert.equal(h.argsFor('create_site').length,1);
});

test('an explicit owner in both access lists keeps a custom Site private', async () => {
  const h = host({ site: { ...ownerSite, access_mode: 'custom', access_policy: ownerPolicy } });
  assert.equal((await h.run()).mode, 'resumed');
  assert.deepEqual(h.argsFor('get_site').map((args) => args.include_mcp_connection), [false, false, true]);
  assert.equal(h.argsFor('create_site').length, 0);
});

for (const restart of [false, true]) {
  test('address discovery and final release use one Site ' + (restart ? 'across a restart' : 'in one run'), async () => {
    const h = host({ addressUnknown: true });
    if (restart) {
      const execute = h.tools.exec_command;
      h.tools.exec_command = (args) => args.cmd.includes("'prepare'") && h.state.site?.current_live_url
        ? { exit_code: 1 } : execute(args);
      await assert.rejects(h.run(), /prepare failed/);
      assert.equal(h.state.site.current_live_url, origin);
      assert.equal(h.state.site.latest_version_number, 1);
      assert.deepEqual(h.argsFor('save_version_and_deploy_private'), [addressRelease]);
      assert.ok(h.argsFor('get_site').every((args) => args.include_mcp_connection === false));
      h.tools.exec_command = execute;
    }
    const result = await h.run();
    assert.equal(result.mode, restart ? 'resumed' : 'installed');
    assert.equal(result.version, 2);
    assert.equal(result.deployment_id, 'd2');
    assert.equal(result.mcp, origin + '/mcp');
    const lookups = h.argsFor('get_site');
    assert.equal(lookups.at(-1).include_mcp_connection, true);
    assert.ok(lookups.slice(0, -1).every((args) => args.include_mcp_connection === false));
    assert.equal((await h.run()).mode, 'existing');
    assert.equal(h.argsFor('create_site').length, 1);
    assert.deepEqual(h.argsFor('save_version_and_deploy_private'), [
      addressRelease, { project_id, commit_sha, archive },
    ]);
  });
}

const viewer = { account_user_id: 'fixture-viewer', role: 'viewer' };
for (const [name, extra] of [
  ['another account', { allowed_account_user_ids: [owner.account_user_id, viewer.account_user_id], allowed_users: [owner, viewer] }],
  ['mismatched owner ID', { allowed_account_user_ids: [viewer.account_user_id] }],
  ['group', { allowed_groups: ['fixture-group'] }],
  ['workspace group', { allowed_workspace_group_ids: ['fixture-workspace-group'] }],
  ['tenant group', { allowed_tenant_group_ids: ['fixture-tenant-group'] }],
]) {
  test('a listed owner does not override access for ' + name, async () => {
    const site = { ...ownerSite, access_mode: 'custom', access_policy: { ...ownerPolicy, ...extra } };
    const h = host({ site });
    await assert.rejects(h.run(), /Owner-only/);
    assert.deepEqual(h.argsFor('get_site'), [{ project_id, include_mcp_connection: false }]);
    assert.equal(h.commands.length, 0);
    assert.equal(h.inputs.length, 0);
  });
}

test('interrupted preparation reuses the registered Site and obtains a fresh write credential', async () => {
  const h = host();
  const execute = h.tools.exec_command;
  h.tools.exec_command = (args) => args.cmd.includes("'prepare'") ? { exit_code: 1 } : execute(args);
  await assert.rejects(h.run(), /prepare failed/);
  h.tools.exec_command = execute;
  assert.equal((await h.run({ resumeId: project_id })).mode, 'resumed');
  assert.equal(h.argsFor('create_site').length, 1);
  assert.deepEqual(h.argsFor('create_source_repository_write_credential'), [{ project_id }]);
  assert.deepEqual(h.inputs, [credential]);
});

test('split save and deploy resumes a saved version, then follows the pending deployment', async () => {
  const h = host({ split: true });
  const { deploy_private_site_version: deploy, get_deployment_status: poll } = h.api;
  h.api.deploy_private_site_version = () => { throw Error('interrupted before deployment'); };
  await assert.rejects(h.run(), /deploy_private_site_version/);
  h.api.deploy_private_site_version = deploy;
  h.api.get_deployment_status = () => { throw Error('poll interrupted'); };
  await assert.rejects(h.run(), /get_deployment_status/);
  h.api.get_deployment_status = poll;
  assert.equal((await h.run()).mode, 'resumed');
  assert.equal(h.argsFor('create_site').length, 1);
  assert.equal(h.inputs.length, 1);
  assert.deepEqual(h.argsFor('save_site_version'), [{ project_id, commit_sha, archive }]);
  assert.deepEqual(h.argsFor('deploy_private_site_version'), Array(2).fill({ project_id, version_id: 'v1' }));
});

test('owner lookup follows pagination and never substitutes a different requested project', async () => {
  const h = host({ site: { ...ownerSite, latest_version_number:3, current_live_url: origin, mcp_connection:{mcp_url:origin+'/mcp'} } });
  h.api.list_sites = ({ cursor }) => cursor ? { items: [h.state.site] } : { items: [], cursor: 'next' };
  assert.equal((await h.run()).mode, 'existing');
  assert.deepEqual(h.argsFor('list_sites')[1], { role: 'owner', limit: 50, cursor: 'next' });
  await assert.rejects(h.run({ resumeId: 'other' }), /not found/);
  assert.equal(h.argsFor('create_site').length, 0);
  assert.equal(h.commands.length, 0);
});

for (const [change, error] of [
  [{ current_user_role: 'editor' }, /owner account/],
  [{ access_mode: 'public' }, /Owner-only/],
  [{ access_policy: { allowed_users: ['another'] } }, /Owner-only/],
  [{ id: 'different' }, /identity mismatch/],
  [{ expected_url: 'https://other.example.chatgpt.site' }, /HTTPS Site address/],
]) {
  test('refuses unsafe Site before preparation: ' + Object.keys(change)[0], async () => {
    const h = host({ site: ownerSite });
    h.api.get_site = () => ({ ...ownerSite, ...change });
    await assert.rejects(h.run(), error);
    assert.deepEqual(h.calls.map(([op]) => op), ['list_sites', 'get_site']);
    assert.equal(h.commands.length, 0);
  });
}

test('missing private input prompt prevents transmission of the source credential', async () => {
  const h = host();
  const execute = h.tools.exec_command;
  h.tools.exec_command = (args) => args.tty ? { exit_code: 0, output: 'closed' } : execute(args);
  await assert.rejects(h.run(), /Credential was not sent/);
  assert.equal(h.inputs.length, 0);
  assert.equal(h.argsFor('save_version_and_deploy_private').length, 0);
});

test('a sharing change during preparation blocks the private release', async () => {
  const h = host();
  const input = h.tools.write_stdin;
  h.tools.write_stdin = (args) => {
    h.state.site.access_mode = 'public';
    return input(args);
  };
  await assert.rejects(h.run(), /Owner-only/);
  assert.equal(h.argsFor('save_version_and_deploy_private').length, 0);
});

test('an earlier failed deployment is reported without publishing or building again', async () => {
  const h = host({ site: { ...ownerSite, latest_version_number: 1 } });
  h.state.version = { project_id, id: 'v1', deployment_id: 'd1' };
  h.api.get_deployment_status = () => ({ project_id, id: 'd1', status: 'failed' });
  await assert.rejects(h.run(), /prior deployment failed/);
  assert.deepEqual(h.calls.map(([op]) => op), [
    'list_sites', 'get_site', 'list_site_versions', 'get_deployment_status',
  ]);
  assert.equal(h.commands.length, 0);
});

test('a status response for a different deployment cannot finish installation', async () => {
  const h = host();
  h.api.get_deployment_status = () => ({ project_id, id: 'different', status: 'succeeded', url: origin });
  await assert.rejects(h.run(), /Deployment identity mismatch/);
  assert.equal(h.argsFor('read_database_overview').length, 0);
});

test('resuming a pending second version waits for the complete workspace and verifies MCP', async () => {
  const h = host({addressUnknown: true});
  const poll = h.api.get_deployment_status;
  h.api.get_deployment_status = () => {
    if (h.state.site.latest_version_number === 2) throw Error('network interrupted');
    return poll();
  };
  await assert.rejects(h.run(), /get_deployment_status/);
  assert.ok(h.state.site.current_live_url);
  assert.equal(h.state.site.mcp_connection, undefined);
  let pending = true;
  h.api.get_deployment_status = () => {
    if (!pending) return poll();
    pending = false;
    return h.state.deployment;
  };
  const result = await h.run();
  assert.equal(result.mcp, origin+'/mcp');
  assert.equal(result.mode, 'resumed');
  assert.equal((await h.run()).mode,'existing');
  assert.equal(h.argsFor('create_site').length, 1);
  assert.equal(h.argsFor('save_version_and_deploy_private').length, 2);
});

// --- 게시한 뒤 ChatGPT 자체 연결 -------------------------------------------
const boardTool = 'mcp__codex_apps__ieum__ieum_board', suggestTool = 'plugin_management__suggest_plugins';
const offering = (h, reply = { status: 'shown' }) => {
  h.suggested = [];
  h.tools[suggestTool] = async (args) => { h.suggested.push(args); return { structuredContent: reply }; };
  return h;
};

test('게시가 끝나면 이 사이트의 플러그인 설치 화면을 한 번 띄운다', async () => {
  const h = offering(host());
  const r = await h.run();
  assert.equal(r.mode, 'installed');
  assert.equal(r.plugin_id, 'fixture-plugin');
  assert.equal(r.connection, 'offered');
  assert.deepEqual(h.suggested, [{ plugin_ids: ['fixture-plugin'] }]);
  assert.ok(h.progress.some((e) => e.stage === 'connect_offered'));
});

test('플러그인이 늦게 생겨도 기다렸다가 연결한다', async () => {
  const h = offering(host()), get = h.api.get_site;
  let left = 3;
  h.api.get_site = (args) => {
    const s = get(args);
    if (args.include_mcp_connection && left-- > 0) delete s.mcp_connection;
    return s;
  };
  const r = await h.run();
  assert.equal(r.connection, 'offered');
  assert.equal(r.mcp, origin + '/mcp');
});

test('끝내 플러그인이 생기지 않으면 설치는 성공으로 두고 연결만 남았다고 알린다', async () => {
  const h = offering(host()), get = h.api.get_site;
  h.api.get_site = (args) => { const s = get(args); delete s.mcp_connection; return s; };
  const r = await h.run();
  assert.equal(r.mode, 'installed');
  assert.equal(r.connection, 'pending');
  assert.equal(r.mcp, null);
  assert.deepEqual(h.suggested, []);
});

test('다른 주소의 MCP가 붙은 사이트는 연결하지 않고 멈춘다', async () => {
  const h = offering(host()), get = h.api.get_site;
  h.api.get_site = (args) => { const s = get(args); if (s.mcp_connection) s.mcp_connection = { mcp_url: 'https://other.example/mcp', plugin_id: 'x' }; return s; };
  await assert.rejects(h.run(), /MCP endpoint/);
  assert.deepEqual(h.suggested, []);
});

test('이미 연결돼 있으면 이 협업실의 답인지 확인하고 설치 화면을 띄우지 않는다', async () => {
  const h = offering(host());
  h.tools[boardTool] = async (args) => { assert.deepEqual(args, {}); return { structuredContent: { room: origin + '/room' } }; };
  assert.equal((await h.run()).connection, 'verified');
  assert.deepEqual(h.suggested, []);
  // 다른 협업실의 이음이 연결돼 있으면 이 사이트의 플러그인을 따로 띄운다.
  h.tools[boardTool] = async () => ({ structuredContent: { room: 'https://other.example/room' } });
  assert.equal((await h.run()).connection, 'offered');
  assert.equal(h.suggested.length, 1);
});

test('이미 설치됨·도구 없음·도구 오류를 구분하고, 연결 문제로 설치를 실패시키지 않는다', async () => {
  const installed = offering(host());
  installed.tools[suggestTool] = async () => ({ content: [{ type: 'text', text: 'Already installed' }] });
  assert.equal((await installed.run()).connection, 'installed');
  assert.equal((await host().run()).connection, 'manual');
  const broken = host();
  broken.tools[suggestTool] = async () => { throw Error('unavailable'); };
  broken.tools[boardTool] = async () => ({ isError: true });
  assert.equal((await broken.run()).connection, 'manual');
});

test('업데이트한 뒤에도 연결을 확인하고, 확인만 할 때는 화면을 띄우지 않는다', async () => {
  const h = offering(updatable());
  await h.run({ update: 'check' });
  assert.deepEqual(h.suggested, []);
  assert.equal((await h.run({ update: 'apply', approvedCommit: old })).connection, 'offered');
  assert.equal(h.suggested.length, 1);
});

// --- 기존 사이트 업데이트 -------------------------------------------------
const old = 'e'.repeat(40);
const plan = { from: '1.20.0', to: '1.44.0', commit: old, migrations: ['drizzle/0048_next.sql'], changed: [] };
function updatable({ info = plan, deployed = {}, ...rest } = {}) {
  const h = host({ site: { ...ownerSite, latest_version_number: 3, current_live_url: origin,
    mcp_connection: { mcp_url: origin + '/mcp', plugin_id: 'fixture-plugin' } }, ...rest });
  h.state.version = { project_id, id: 'v3', deployment_id: 'd3', commit_sha: old, archive_storage: { file_count: 8 } };
  h.state.deployment = { project_id, id: 'd3', status: 'succeeded', url: origin, ...deployed };
  const fresh = h.api.get_deployment_status;
  h.api.get_deployment_status = (args) => (args.deployment_id === 'd3' ? h.state.deployment : fresh(args));
  const { exec_command: exec, write_stdin: write } = h.tools;
  let op = '';
  h.dirs = [];
  h.tools.exec_command = async (args) => {
    if (args.cmd.includes("'inspect'") || args.cmd.includes("'push'")) {
      op = args.cmd.includes("'inspect'") ? 'inspect' : 'push';
      h.commands.push(args);
      return { session_id: 17, output: 'Ready for private Site input' };
    }
    if (args.cmd.includes("'prepare'")) {
      h.commands.push(args);
      const dir = /'--directory' '([^']+)'/.exec(args.cmd)[1];
      h.dirs.push(dir);
      return { exit_code: 0, output: JSON.stringify({ project_id, origin, archive: dir + '/release.tgz', passed: 1 }) };
    }
    return exec(args);
  };
  h.tools.write_stdin = async (args) => {
    if (op !== 'inspect') return write(args);
    h.inputs.push(JSON.parse(args.chars));
    return { exit_code: 0, output: JSON.stringify({ project_id, ...info }) };
  };
  return h;
}

test('update check reports the versions and publishes nothing', async () => {
  const h = updatable();
  const r = await h.run({ update: 'check' });
  assert.equal(r.mode, 'update-available');
  for (const k of ['from', 'to', 'commit', 'migrations', 'changed']) assert.deepEqual(r[k], plan[k], k);
  assert.equal(r.room, origin + '/room');
  assert.equal(h.argsFor('save_version_and_deploy_private').length, 0);
  assert.equal(h.argsFor('create_site').length, 0);
  assert.ok(!JSON.stringify([h.commands, h.calls, h.progress, r]).includes(credential.token));
  assert.equal((await updatable({ info: { ...plan, from: '1.44.0' } }).run({ update: 'check' })).mode, 'current');
});

test('an approved update goes to the same Site in a fresh folder and verifies the result', async () => {
  const h = updatable();
  await assert.rejects(h.run({ update: 'apply' }), /approve/i);
  assert.equal(h.argsFor('save_version_and_deploy_private').length, 0);
  const r = await h.run({ update: 'apply', approvedCommit: old });
  assert.equal(r.mode, 'updated');
  assert.equal(r.from, '1.20.0');
  assert.equal(r.to, '1.44.0');
  assert.equal(r.version, 4);
  assert.equal(r.url, origin);
  assert.equal(r.schema_verified, true);
  assert.deepEqual(h.dirs, [directory + '-v1.44.0']);
  assert.equal(h.argsFor('create_site').length, 0);
  assert.equal(h.argsFor('save_version_and_deploy_private').length, 1);
  const push = h.commands.map((c) => c.cmd).find((c) => c.includes("'push'"));
  assert.ok(push.includes("'--approved-commit' '" + old + "'") && !push.includes('--replace-source'));
});

test('an update stops for edited source, an unfinished install, or a failed release', async () => {
  for (const changed of [null, ['ui/app.js']]) {
    const h = updatable({ info: { ...plan, changed } });
    await assert.rejects(h.run({ update: 'apply', approvedCommit: old }), /edited/i);
    assert.equal(h.dirs.length, 0);
    assert.equal((await h.run({ update: 'apply', approvedCommit: old, replaceSource: true })).mode, 'updated');
    assert.ok(h.commands.some((c) => c.cmd.includes("'--replace-source'")));
  }
  await assert.rejects(updatable().run({ update: 'apply', approvedCommit: 'f'.repeat(40) }), /changed/i);
  await assert.rejects(host({ site: ownerSite }).run({ update: 'check' }), /Finish the installation/);
  await assert.rejects(host().run({ update: 'check' }), /not found/);
  const failed = updatable({ deployed: { status: 'failed' } });
  assert.equal((await failed.run({ update: 'check' })).last_deployment, 'failed');
  await assert.rejects(failed.run({ update: 'apply', approvedCommit: old }), /database/i);
});

test('an interrupted update resumes the running release instead of publishing twice', async () => {
  const h = updatable({ info: { ...plan, from: '1.44.0' }, deployed: { status: 'publishing' } });
  let polls = 0;
  h.api.get_deployment_status = () => ({ ...h.state.deployment, status: ++polls < 3 ? 'publishing' : 'succeeded' });
  assert.equal((await h.run({ update: 'apply', approvedCommit: old })).mode, 'updated');
  assert.equal(h.argsFor('save_version_and_deploy_private').length, 0);
  // 소스는 올라갔지만 배포 전에 끊긴 경우: 지금 게시된 커밋이 다르면 이어서 게시한다.
  const pushed = updatable({ info: { ...plan, from: '1.44.0', commit: commit_sha } });
  assert.equal((await pushed.run({ update: 'check' })).mode, 'update-available');
  assert.equal((await pushed.run({ update: 'apply', approvedCommit: commit_sha })).mode, 'updated');
  assert.equal(pushed.argsFor('save_version_and_deploy_private').length, 1);
});

const taken = () => ({ isError: true, content: [{ type: 'text', text: 'Slug is already taken' }] });
const install = (h) => provision({ tools: h.tools, skillDir: '/skills/ieum-install', sitesDir: '/sites', progress: (x) => h.progress.push(x), pause: async () => {} });

test('a short address that someone else owns is replaced by another one', async () => {
  const h = host({ refuse: [taken, taken] });
  await install(h);
  // 한 단어를 차례로 써 보고, 그 사이 만들어진 사이트가 없는지 매번 목록을 확인한다.
  assert.deepEqual(h.argsFor('create_site').map((x) => x.slug), ['ieum', 'haru', 'sol']);
  assert.equal(h.argsFor('list_sites').length, 3);
  // 거절하는 말은 서비스마다 다르다.
  for (const text of ['This slug is not available', 'slug_not_available', "That address isn't available", 'Slug must be unique', 'slug is used by another site']) {
    const said = host({ refuse: [() => ({ isError: true, content: [{ type: 'text', text }] })] });
    await install(said);
    assert.equal(said.argsFor('create_site').length, 2, text);
  }
  // 짧은 이름을 받지 않는 곳에서는 길이가 넉넉한 마지막 이름까지 간다.
  const short = () => ({ isError: true, content: [{ type: 'text', text: 'Invalid slug: at least 6 characters' }] });
  const picky = host({ refuse: [short, short, short, short, short] });
  await install(picky);
  assert.equal(picky.argsFor('create_site').at(-1).slug, 'ieum-haru274');
  const never = host({ refuse: slugs.map(() => taken) });
  await assert.rejects(install(never), /create_site/);
  assert.equal(never.argsFor('create_site').length, slugs.length);
});

test('an unrelated Site of the owner with a plain name does not stop the installation', async () => {
  const other = { id: 'appgprj_' + 'z'.repeat(32), title: '내 가게', slug: 'haru', description: '' };
  const h = host();
  const list = h.api.list_sites;
  h.api.list_sites = () => ({ items: [other, ...list().items] });
  await install(h);
  assert.equal(h.argsFor('create_site').length, 1);
});

test('any other failure of the first registration is never retried', async () => {
  for (const refuse of [
    () => ({ isError: true, content: [{ type: 'text', text: 'Quota reached' }] }),
    () => ({ isError: true, content: [{ type: 'text', text: 'Permission denied: site name already managed' }] }),
    () => { throw Error('network timeout'); },
    // The answer was lost but the Site exists.
    (state, args) => { state.site = { ...ownerSite, ...args }; return taken(); },
  ]) {
    const h = host({ refuse: [refuse] });
    await assert.rejects(install(h), /create_site/);
    assert.equal(h.argsFor('create_site').length, 1);
  }
});

test('new addresses are one word, and the Cloudflare installer draws from the same words', () => {
  const inspect = `
import json, runpy
kit = runpy.run_path('skills/ieum-install/scripts/install.py')
print(json.dumps([list(kit['WORDS']), [kit['addresses']() for _ in range(20)], [bool(kit['SLUG'].fullmatch(s)) for s in
  ('ieum', 'haru', 'haru27', 'ieum-haru274', 'ieum-personal-0123456789ab', 'ieum-haru27', 'ieum-personal-xyz', 'ieum-', 'other-haru274')]]))`;
  const [words, drawn, shapes] = JSON.parse(execFileSync('python3', ['-X', 'utf8', '-I', '-B', '-c', inspect], { encoding: 'utf8', env: { PATH: process.env.PATH } }));
  assert.deepEqual(shapes, [true, true, true, true, true, false, false, false, false]);
  for (const list of drawn) {
    assert.equal(list[0], 'ieum');
    assert.ok(list.slice(1, 4).every((x) => words.includes(x)) && new Set(list).size === 6, list.join());
  }
  assert.deepEqual(shortNames(() => 0).slice(0, words.length), words);
});
