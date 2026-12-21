// ChatGPT Sites 업데이트: 설치된 소스를 확인하고(inspect), 동의한 상태 그대로일 때만 새 버전 커밋을 얹는다(advance).
// 실제 Sites 대신 이 PC의 임시 Git 저장소를 원격으로 쓴다.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const project = 'appgprj_' + 'updatecheck0001';
const origin = 'https://ieum-personal-' + '0123456789ab' + '.chatgpt' + '.site';

// 설치 도구를 불러와 예전 버전 설치 → (선택) 직접 수정 → 확인 → 올리기를 차례로 해 본다.
const script = `
import json, os, runpy, subprocess, sys
from pathlib import Path
kit = runpy.run_path('skills/ieum-install/scripts/install.py')
# 검사에 필요한 파일만 남겨 빠르게 돌린다. 전체 소스는 installation.test.mjs가 확인한다.
share = kit['personalize'].__globals__
full, sha = share['source']()
sql = sorted(n for n in full if n.startswith('drizzle/') and n.endswith('.sql'))
keep = {'package.json', 'shared/guide.json', 'skills/ieum/SKILL.md', 'skills/ieum/agents/openai.yaml', 'ui/style.css', 'ui/app.js', *sql[:2], sql[-1]}
share['source'] = lambda: ({n: full[n] for n in keep}, sha)
share['GENERATED'] = []
work, project, origin, case = Path(sys.argv[1]), sys.argv[2], sys.argv[3], json.loads(sys.argv[4])
env = {**os.environ, 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': os.devnull}
def sh(*args, cwd):
    return subprocess.run(args, cwd=cwd, env=env, check=True, capture_output=True, text=True, encoding='utf-8').stdout.strip()
remote = work / 'remote.git'
sh('git', 'init', '-q', '--bare', '--initial-branch=main', str(remote), cwd=work)
tree = kit['personalize'](project, origin)
old = dict(tree)
info = json.loads(old['ieum-install.json'])
info['version'] = case.get('from', '1.0.0')
gone = case.get('missing_migration')
if gone:
    name = sorted(n for n in old if n.startswith('drizzle/') and n.endswith('.sql'))[-1]
    old.pop(name); info['files'].pop(name)
old['ui/style.css'] = '/* old */'
info['files']['ui/style.css'] = kit['blob']('/* old */')
if case.get('legacy'): info.pop('files')
if case.get('other_project'): info['project_id'] = 'appgprj_' + 'anotherproject01'
old['ieum-install.json'] = kit['dump'](info)
if case.get('edited'): old['ui/app.js'] += '\\n// my change'
if case.get('added'): old['my-note.txt'] = 'mine'
if case.get('changed_migration'):
    name = sorted(n for n in old if n.startswith('drizzle/') and n.endswith('.sql'))[0]
    old[name] += '\\n-- changed'; info['files'][name] = kit['blob'](old[name]); old['ieum-install.json'] = kit['dump'](info)
src = work / 'old'
for name, body in old.items():
    dest = src / name; dest.parent.mkdir(parents=True, exist_ok=True); dest.write_bytes(body.encode())
sh('git', 'init', '-q', '--initial-branch=main', cwd=src)
sh('git', 'add', '-A', '-f', cwd=src)
sh('git', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'old', cwd=src)
sh('git', 'push', '-q', str(remote), 'HEAD:main', cwd=src)
before = sh('git', 'rev-parse', 'main', cwd=remote)
out = {'before': before}
try:
    out['info'] = kit['inspect_source'](str(remote), 'main', env, env, project, origin)
    new = work / 'new'
    for name, body in tree.items():
        dest = new / name; dest.parent.mkdir(parents=True, exist_ok=True); dest.write_bytes(body.encode())
    if case.get('moved'):
        (src / 'late.txt').write_text('x'); sh('git', 'add', '-A', cwd=src)
        sh('git', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'late', cwd=src)
        sh('git', 'push', '-q', str(remote), 'HEAD:main', cwd=src)
    push = lambda: kit['publish_source'](new, sorted(tree), project, origin, str(remote), 'main', env, env,
                                 {'commit': before, 'replace': bool(case.get('replace'))})
    out['push'] = push()
    out['again'] = push()
    out['parent'] = sh('git', 'rev-parse', 'main^', cwd=remote)
    out['same'] = all(sh('git', 'show', 'main:' + n, cwd=remote) == b.strip() for n, b in tree.items() if n in ('ui/style.css', 'ui/app.js', 'ieum-install.json'))
except ValueError as e:
    out['error'] = str(e)
out['head'] = sh('git', 'rev-parse', 'main', cwd=remote)
print(json.dumps(out))
`;

async function run(t, change = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ieum-update-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { stdout: out } = await promisify(execFile)('python3', ['-X', 'utf8', '-I', '-B', '-c', script, dir, project, origin, JSON.stringify(change)],
    { encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } });
  return JSON.parse(out.trim().split('\n').at(-1));
}

describe('ChatGPT Sites 업데이트', { concurrency: 4 }, () => {
test('업데이트 · 바뀔 버전과 새 데이터 구조를 알려 주고, 이전 커밋 위에 새 버전을 한 번만 얹는다', async (t) => {
  const r = await run(t, { missing_migration: true });
  assert.equal(r.error, undefined);
  assert.equal(r.info.from, '1.0.0');
  assert.equal(r.info.to, version);
  assert.equal(r.info.commit, r.before);
  assert.deepEqual(r.info.changed, []);
  assert.equal(r.info.migrations.length, 1);
  assert.match(r.info.migrations[0], /^drizzle\/\d{4}_/);
  assert.equal(r.parent, r.before, '예전 기록을 지우지 않는다');
  assert.equal(r.push.commit_sha, r.head);
  assert.equal(r.again.commit_sha, r.head, '이어서 실행해도 커밋이 늘지 않는다');
  assert.ok(r.same);
});

test('업데이트 · 직접 고친 사이트는 고친 파일을 알리고 멈추며, 동의했을 때만 바꾼다', async (t) => {
  for (const change of [{ edited: true }, { added: true }]) {
    const r = await run(t, change);
    assert.deepEqual(r.info.changed, [change.edited ? 'ui/app.js' : 'my-note.txt']);
    assert.match(r.error, /edited/i);
    assert.equal(r.head, r.before);
  }
  const yes = await run(t, { edited: true, replace: true });
  assert.equal(yes.error, undefined);
  assert.equal(yes.parent, yes.before);
});

test('업데이트 · 파일 기록이 없는 1.21.0 이전 설치본은 고쳤는지 알 수 없다고 말하고 동의를 받는다', async (t) => {
  const r = await run(t, { legacy: true });
  assert.equal(r.info.changed, null);
  assert.match(r.error, /edited/i);
  assert.equal(r.head, r.before);
  assert.equal((await run(t, { legacy: true, replace: true })).error, undefined);
});

for (const [name, change, error] of [
  ['더 새 버전으로 설치된 사이트', { from: '99.0.0' }, /newer/],
  ['다른 프로젝트의 소스', { other_project: true }, /different/i],
  ['이미 적용한 데이터 구조가 다른 사이트', { changed_migration: true }, /schema/i],
  ['확인한 뒤에 소스가 바뀐 사이트', { moved: true }, /changed after/i],
]) {
  test('업데이트 · 올리지 않는다: ' + name, async (t) => {
    const r = await run(t, { ...change, replace: true });
    assert.match(r.error, error);
    if (!change.moved) assert.equal(r.head, r.before);
    assert.equal(r.push, undefined);
  });
}
});
