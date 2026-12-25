"""Materialize a new owner-scoped Sites project. No account token is needed for the build."""
import argparse
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit

KIND = 'ieum-personal/v1'
VERSION = '1.36.0'
ROLES = ('pickle', 'duet', 'muse', 'dots', 'gemini', 'grok')
SOURCE_SHA256 = '__SOURCE_SHA256__'
HOME = Path(__file__).resolve().parents[1]
UPSTREAM = 'https://ieum.example.invalid'
TITLE = '이음 · 내 AI 협업실'
# One word is enough: ieum first, then another plain word when that address is taken.
# Older installations keep ieum-personal-<12 hex>.
WORDS = (
    'haru', 'haneul', 'byeol', 'bada', 'namu', 'sol', 'dal', 'bom', 'gaon', 'maru', 'nuri', 'dasom', 'sora', 'garam',
    'noeul', 'baram', 'onda', 'saebom', 'mirae', 'danbi', 'dalbit', 'byeolbit', 'haessal', 'gureum', 'narae',
    'areum', 'hanbit', 'boram', 'onnuri', 'pureum', 'dodam', 'darae', 'miru', 'nabi', 'parang', 'sonamu', 'haedal',
    'gaeul', 'gyeoul', 'yeoreum', 'madang', 'darak', 'sarang', 'modu', 'hamkke', 'dure', 'pumasi', 'sallim', 'iyagi',
    'gotgan', 'chaekbang', 'saebyeok', 'noeulbit', 'kkumteo', 'jari', 'ondal', 'norang', 'dongne', 'maeul',
)
SLUG = re.compile(r'ieum(?:-personal-[a-f0-9]{12}|-[a-z]{2,10}[0-9]{3})?|[a-z]{2,10}(?:[0-9]{2})?')
ID = re.compile(r'appgprj_[a-zA-Z0-9_-]{12,100}')
SAFE_NAME = re.compile(r'^[a-zA-Z0-9_./-]+$')
MIGRATION = re.compile(r'drizzle/\d{4}_[a-z0-9_]+\.sql')
LATEST_MIGRATION = 'drizzle/0052_route_test.sql'


def check(value, message):
    if not value:
        raise ValueError(message)


def dump(data):
    return json.dumps(data, ensure_ascii=False, indent=2) + '\n'


def run(argv, root=None, env=None, label=None):
    result = subprocess.run(argv, cwd=root, env=env, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, timeout=480 if '--test' in argv else 180)
    check(result.returncode == 0, label or 'Command failed: ' + argv[0])
    return result.stdout.strip()


def source():
    file = HOME / 'assets/source.json'
    if file.exists():
        raw = file.read_bytes()
        check(hashlib.sha256(raw).hexdigest() == SOURCE_SHA256, 'Installer source integrity check failed')
    else:
        # Source checkout convenience. The release ZIP includes its own template.
        check(SOURCE_SHA256.startswith('__'), 'Missing bundled assets/source.json')
        archive = HOME.parents[1] / 'downloads/ieum-install.zip'
        with zipfile.ZipFile(archive) as z:
            raw = z.read('ieum-install/assets/source.json')
            script = z.read('ieum-install/scripts/install.py')
        check(hashlib.sha256(raw).hexdigest().encode() in script, 'Rebuild the installation ZIP')
    tree = json.loads(raw)
    for name, body in tree.items():
        path = PurePosixPath(name)
        check(SAFE_NAME.fullmatch(name) and not path.is_absolute() and '..' not in path.parts
              and '.git' not in path.parts and path.as_posix() == name and isinstance(body, str),
              'Invalid application source')
    check({'worker/index.js', 'worker/rest-poll.js', 'scripts/build.mjs', 'worker/oauth.js', 'scripts/materials.py',
           'worker/coordination.js', 'test/coordination.test.mjs',
           'worker/live.js','worker/recovery.js','worker/guidance.js','worker/mcp-events.js','worker/thread.js',
           'ui/automation.js','ui/live.js','ui/pulse.js','test/automation-recovery.test.mjs','test/guidance.test.mjs',
           'worker/files.js', 'worker/extract.js', 'worker/drive.js',
           'worker/projects.js','worker/steps.js','shared/plan.js','shared/documents.js',
           'ui/compose.js','ui/compose.css','shared/compose.js','shared/notice.js','shared/hangul.js','shared/presentation.js','shared/poster.js','shared/pilot.mjs','ui/pilot.js','test/projects.test.mjs',
           'test/files.test.mjs', 'test/extract.test.mjs', 'test/drive.test.mjs',
           'worker/access-auth.js','worker/d1-bucket.js','worker/passkey.js','worker/login-page.js','worker/connect.js',
           'worker/rest-v2.js','worker/dots-cloud.js','worker/plan.js','test/plan.test.mjs','test/connect-pair.test.mjs',
           'shared/capabilities.json','shared/capabilities.js','worker/deliverables.js','test/deliverables.test.mjs','test/result-maker.test.mjs',
           *(f'skills/ieum-{role}/SKILL.md' for role in ROLES),
           'ui/prompts.json', 'shared/guide.json', 'skills/ieum/SKILL.md'}.issubset(tree),
          'Application template incomplete')
    check(json.loads(tree['package.json'])['version'] == VERSION, 'Unexpected installation package version')
    # Sites applies drizzle/ in order on a fresh D1. Every NNNN_name.sql must be present without gaps,
    # listed in the journal in the same order, up to the latest schema this release needs.
    sql = sorted(x for x in tree if x.startswith('drizzle/') and x.endswith('.sql'))
    journal = json.loads(tree.get('drizzle/meta/_journal.json', '{}')).get('entries', [])
    check(all(MIGRATION.fullmatch(name) and int(name[8:12]) == index for index, name in enumerate(sql))
          and LATEST_MIGRATION in tree
          and [(e['idx'], 'drizzle/' + e['tag'] + '.sql') for e in journal] == list(enumerate(sql)),
          'Missing schema migrations')
    return tree, hashlib.sha256(raw).hexdigest()


def addresses():
    """Names to try in order, the shortest first. The last one is long enough for hosts that refuse short names."""
    words = secrets.SystemRandom().sample(WORDS, 5)
    return ['ieum', *words[:3], words[3] + str(10 + secrets.randbelow(90)), 'ieum-' + words[4] + str(100 + secrets.randbelow(900))]


def preflight():
    _, sha = source()
    for tool in ['git', 'node', 'npm']:
        check(shutil.which(tool), 'Required tool missing: ' + tool)
    node = run(['node', '-p', 'process.versions.node'])
    check(int(node.split('.')[0]) >= 24, 'Node.js 24 or newer is required')
    check(sys.version_info >= (3, 9), 'Python 3.9 or newer is required')
    return {'kind': KIND, 'version': VERSION, 'template_sha256': sha, 'node': node,
            'slugs': addresses(), 'title': TITLE}


def identity(project, origin):
    check(ID.fullmatch(project), 'Use the exact Sites project ID')
    url = urlsplit(origin)
    check(url.scheme == 'https' and origin == 'https://' + (url.hostname or '')
          and url.hostname.endswith(('.chatgpt.site', '.chatgpt-team.site'))
          and all(re.fullmatch(r'[a-z0-9][a-z0-9-]{0,62}', part) for part in url.hostname.split('.'))
          and SLUG.fullmatch(url.hostname.split('.')[0]) and origin != UPSTREAM,
          'Use the HTTPS expected_url returned for this personal Site, without path or query')


def initial_tree(project):
    check(ID.fullmatch(project), 'Invalid initial Site')
    # Address discovery serves no application or user data. Preserve the exact
    # first commit for resumable installs and provision both stores in the final release.
    return {
        '.openai/hosting.json': dump({'project_id': project, 'd1': None, 'r2': None}),
        'worker/index.js': """// ieum-personal/v1 — request the canonical origin before configuring OAuth
export default {fetch(){return new Response("이음 개인 협업실을 준비하고 있습니다.", {headers: {"Content-Type":"text/plain; charset=utf-8", "Cache-Control":"no-store"}})}};
""",
    }


def personalize(project, origin):
    if origin == "pending":
        return initial_tree(project)
    identity(project, origin)
    tree, sha = source()
    for path, body in tree.items():
        body = body.replace(UPSTREAM, origin).replace('이음 · AI 협업실', TITLE)
        if path == 'shared/guide.json':
            guide = json.loads(body)
            guide['privacy'] = ('내 ChatGPT 계정에 만든 나만의 협업실입니다. 처음에는 나만 볼 수 있습니다. '
                                '나만 보는 상태에서는 다른 브라우저나 다른 AI 앱이 연결되지 않을 수 있습니다. '
                                '피클은 내가 승인하면 부탁한 글과 비서들의 결과를 봅니다. '
                                '파일은 나와 올린 비서, 내가 고른 비서만 볼 수 있습니다.')
            guide['install'][1] = ('이 사이트의 소유자 계정으로 ‘이음 · 내 AI 협업실’ 플러그인을 확인하세요. '
                                   '도구를 사용할 때는 연결된 서버 주소가 ' + origin + '/mcp 인지 확인하세요.')
            # ChatGPT 로그인으로 바로 이어지는 연결. 주소를 직접 넣는 방법은 비공개 사이트에서 막힌다.
            site, flow = guide['chatgptSite']['dots'], guide['setupFlow']['roles']['dots']
            guide['roles']['dots']['method'] = site['method']
            guide['roles']['dots']['steps'][0] = site['step']
            next(s for s in flow['steps'] if s['id'] == 'connect').update(site['connect'])
            flow['alt'] = site['alt'] + [x for x in flow['alt'] if 'custom MCP' not in x and 'chatgpt.com/plugins' not in x and '직접 추가한 연결' not in x]
            body = dump(guide)
        if path == 'skills/ieum/SKILL.md':
            body = body.replace('은 공개되어 있고 협업실은 소유자의 ChatGPT 계정별로 분리됩니다.',
                                '은 내 계정의 독립 설치본입니다. 외부 연결은 사이트 접근 권한에 따라 제한됩니다.')
            body = body.replace('## 로그인과 연결 확인', '## 로그인과 연결 확인\n\n' +
                                '이 설치본에서는 ' + origin + '/mcp 의 계정 플러그인만 사용하세요. '
                                '서버를 확인할 수 없으면 다른 협업실의 도구로 대체하지 마세요.')
        if path == 'skills/ieum/agents/openai.yaml':
            body = body.replace('display_name: "이음 AI 협업실"', 'display_name: "' + TITLE + '"')
        check(UPSTREAM not in body, 'Old service origin detected')
        tree[path] = body
    tree['.openai/hosting.json'] = dump({'project_id': project, 'd1': 'DB', 'r2': 'BUCKET',
                                        'capabilities': ['mcp']})
    tree['ieum-install.json'] = dump({'kind': KIND, 'version': VERSION, 'project_id': project,
                                       'origin': origin, 'template_sha256': sha,
                                       'files': {name: blob(body) for name, body in sorted(tree.items())}})
    return tree


def materialize(root, project, origin):
    tree = personalize(project, origin)
    check(not root.is_symlink(), 'Choose a fresh site directory')
    root.mkdir(exist_ok=True, parents=True)
    # Do not adopt or update another checkout, even if the name happens to match.
    if any(root.iterdir()):
        receipt = root / ('worker/index.js' if origin=='pending' else 'ieum-install.json')
        check(receipt.is_file() and receipt.read_text(encoding='utf-8') == tree[receipt.relative_to(root).as_posix()],
              'Another installation or a nonempty checkout exists here')
    for name, body in tree.items():
        dest = root / name
        check(not dest.is_symlink() and dest.resolve().is_relative_to(root.resolve()),
              'Unexpected source link')
        if dest.exists():
            check(dest.read_text(encoding='utf-8') == body, 'Local modifications detected: ' + name)
    for name in sorted(tree, key=lambda n: n not in ('ieum-install.json', 'worker/index.js')):
        dest = root / name
        if not dest.exists():
            dest.parent.mkdir(exist_ok=True, parents=True)
            with dest.open('x', encoding='utf-8', newline='') as handle:
                handle.write(tree[name])
    return tree


def build(root, project, origin):
    names = list(materialize(root, project, origin))
    if origin == 'pending':
        # Some accounts return no expected_url. Obtain it via an owner-only, data-free first version.
        dest = root/'dist/server/index.js'
        check(not dest.is_symlink() and dest.resolve().is_relative_to(root.resolve()), 'Invalid target')
        dest.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(root/'worker/index.js', dest)
        run(['node','--check',str(dest)], root)
        return package(root, project, origin, ['.openai/hosting.json','dist/server/index.js'], dest.read_text(), '')
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1')
    # Optional Drive credentials belong only to a user's deployed Worker.
    # Cloudflare build settings must not leak into a Sites build.
    for key in ('GOOGLE_DRIVE_CLIENT_ID', 'GOOGLE_DRIVE_CLIENT_SECRET', 'GOOGLE_DRIVE_TOKEN_KEY',
                'IEUM_ORIGIN', 'IEUM_ACCESS_SECONDS', 'IEUM_TEST_FILES'):
        env.pop(key, None)
    # Build and test use only the Node/Python standard libraries. No dependency install or npm hooks.
    run(['node', 'scripts/build.mjs'], root, env, 'Worker build failed. Check node scripts/build.mjs.')
    tests = run(['node', '--test', *sorted(x for x in names if x.endswith('.test.mjs'))],
                root, env, 'Local tests failed. Check npm test in the generated project.')
    run(['python3', 'scripts/materials.py', '--check'], root, env, 'Guide or skill is out of date')
    files = ['.openai/hosting.json', 'dist/server/index.js'] + sorted(n for n in names if n.startswith('drizzle/'))
    worker = (root/'dist/server/index.js').read_text()
    check(UPSTREAM not in worker and origin in worker and TITLE in worker, 'Invalid Worker origin')
    with zipfile.ZipFile(root/'ui/skill.zip') as z:
        check(all(UPSTREAM.encode() not in z.read(item) for item in z.namelist()),
              'Bundled skill still contains the public origin')
    return package(root, project, origin, files, worker, tests)


def package(root, project, origin, files, worker, tests):
    fd, path = tempfile.mkstemp(prefix='ieum-publish-', suffix='.tar', dir=root.parent)
    os.close(fd)
    with tarfile.open(path, 'w', format=tarfile.USTAR_FORMAT) as tar:
        for name in files:
            target = root / name
            check(target.is_file() and not target.is_symlink(), 'Invalid deployment file')
            tar.add(target, arcname=name, recursive=False)
    count = re.search(r'\bpass (\d+)', tests)
    return {'project_id': project, 'origin': origin, 'archive': path, 'directory': str(root),
            'worker_sha256': hashlib.sha256(worker.encode()).hexdigest(),
            'passed': int(count.group(1)) if count else None}


def receive():
    check(sys.stdin.isatty(), 'Use a hidden-input terminal for the Site credential')
    import termios
    attr = termios.tcgetattr(0)
    attr[3] &= ~termios.ECHO
    termios.tcsetattr(0, termios.TCSANOW, attr)
    print('Ready for private Site input', flush=True)
    return json.loads(sys.stdin.readline())


def blob(body):
    """Git object id of a text file. Recorded per file so an update can tell what the owner edited."""
    data = body.encode()
    return hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest()


def order(version):
    check(re.fullmatch(r'\d+\.\d+\.\d+', version), 'Unexpected version')
    return tuple(int(x) for x in version.split('.'))


def access(project):
    """Read the Site credential from hidden input. Returns the remote, branch and Git environments."""
    credential = receive()
    remote = credential['remote_url']
    host = urlsplit(remote)
    check(host.scheme == 'https' and host.hostname in ('git.chatgpt-team.site', 'git.chatgpt.site')
          and host.netloc == host.hostname and host.path.split('/')[-1] in (project, project+'.git')
          and not host.query and not host.fragment, 'Unexpected Sites Git repository')
    branch = credential['branch']
    check(re.fullmatch('[a-zA-Z0-9_-]+', branch) and not credential.get('publish_on_push_accepted'),
          'Check the target branch or outstanding publication first')
    base = {**os.environ, 'GIT_TERMINAL_PROMPT': '0', 'GIT_CONFIG_NOSYSTEM': '1',
            'GIT_CONFIG_GLOBAL': os.devnull}
    for name in list(base):
        if name.startswith(('GIT_TRACE','GIT_CONFIG_KEY_','GIT_CONFIG_VALUE_')) or name in ('GIT_CURL_VERBOSE','GIT_CONFIG_COUNT'):
            del base[name]
    auth = dict(base)
    if credential.get('auth_mode') != 'work_proxy':
        token = credential.get('token')
        check(token and not any(c.isspace() for c in token), 'Missing Site credential')
        auth.update(GIT_CONFIG_COUNT='1', GIT_CONFIG_KEY_0='http.'+remote+'.extraHeader',
                    GIT_CONFIG_VALUE_0='Authorization: Bearer '+token)
    return remote, branch, base, auth


def git_in(folder, base, auth):
    def git(*args, network=False):
        return run(['git', '-c', 'core.hooksPath='+os.devnull, '-c', 'http.followRedirects=false',
                    *args], folder, auth if network else base, 'Sites Git ' + args[0] + ' failed')
    return git


GENERATED = ['ui/skill.zip', 'skills/ieum/references/setup.md', *(f'downloads/ieum-{role}.zip' for role in ROLES)]


def compare(git, sha, project, origin):
    """What an update of this commit would change. Reads only the installed source."""
    names = {}
    for line in git('-c', 'core.quotePath=false', 'ls-tree', '-r', sha).splitlines():
        meta, name = line.split('\t', 1)
        names[name] = meta.split()[2]
    check('ieum-install.json' in names, 'No completed Ieum installation on this Site. Finish the installation first')
    info = json.loads(git('show', sha+':ieum-install.json'))
    check(info.get('kind') == KIND and info.get('project_id') == project and info.get('origin') == origin,
          'The Site source belongs to a different installation')
    check(order(info['version']) <= order(VERSION),
          'Installed version ' + info['version'] + ' is newer than this installer ' + VERSION)
    tree = personalize(project, origin)
    migrations = [n for n in sorted(names) if MIGRATION.fullmatch(n)]
    # Applied migrations never change. A different one means this database cannot be upgraded by this release.
    check(all(n in tree and blob(tree[n]) == names[n] for n in migrations), 'The installed database schema differs from this release')
    files = info.get('files')
    changed = None
    if isinstance(files, dict):
        known = {*files, *GENERATED, 'ieum-install.json'}
        changed = sorted({n for n in files if names.get(n) != files[n]}
                         | {n for n in names if n not in known and not n.startswith('dist/')})
    return {'from': info['version'], 'to': VERSION, 'commit': sha, 'changed': changed,
            'migrations': sorted(n for n in tree if MIGRATION.fullmatch(n) and n not in names)}


def inspect_source(remote, branch, base, auth, project, origin):
    with tempfile.TemporaryDirectory(prefix='ieum-inspect-') as tmp:
        git = git_in(tmp, base, auth)
        git('init', '-q')
        git('fetch', '--quiet', remote, 'refs/heads/'+branch, network=True)
        return {'project_id': project, **compare(git, git('rev-parse', 'FETCH_HEAD'), project, origin)}


def inspect(root, project, origin):
    identity(project, origin)
    return inspect_source(*access(project), project, origin)


def publish_source(root, files, project, origin, remote, branch, base, auth, update=None):
    # A fresh Git directory prevents local hooks or extra files from entering the push.
    with tempfile.TemporaryDirectory(prefix='ieum-source-') as tmp:
        for name in files:
            dest = Path(tmp)/name
            dest.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(root/name,dest)
        git = git_in(tmp, base, auth)
        author = ('-c','user.name=Ieum Installer','-c','user.email=installer@example.invalid')
        git('init', '-q', '--initial-branch='+branch)
        git('add', '-f', '--', *files)
        git(*author,'commit','-qm','Install Ieum personal workspace ' + VERSION)
        ref = 'refs/heads/'+branch
        heads = git('ls-remote','--heads',remote,network=True)
        check(heads or not update, 'No completed Ieum installation on this Site. Finish the installation first')
        if heads:
            check(any(line.endswith('\t'+ref) for line in heads.splitlines()), 'Different Site branch found')
            git('fetch','--quiet',remote,ref,network=True)
            sha = git('rev-parse','FETCH_HEAD')
            if git('rev-parse','HEAD^{tree}') != git('rev-parse','FETCH_HEAD^{tree}'):
                if update:
                    # The owner approved one exact commit. Anything newer needs a new look.
                    check(sha == update['commit'], 'The Site source changed after the check. Check the update again')
                    state = compare(git, sha, project, origin)
                    check(state['changed'] == [] or update['replace'],
                          'The Site source was edited, or its edits are unknown. Ask the owner before replacing it')
                    message = 'Update Ieum personal workspace ' + state['from'] + ' to ' + VERSION
                else:
                    # Only the exact, empty address-registration commit may be advanced, never a user checkout.
                    initial = initial_tree(project)
                    check(origin != 'pending' and set(git('ls-tree','--name-only','-r',sha).splitlines()) == set(initial)
                          and all(git('show',sha+':'+name) == content.strip() for name,content in initial.items())
                          and len(git('rev-list','--parents','-n','1',sha).split()) == 1,
                          'Existing Site source differs. No changes pushed.')
                    message = 'Configure the private Ieum workspace'
                sha = git(*author,'commit-tree',git('rev-parse','HEAD^{tree}'),'-p',sha,'-m',message)
                git('push','--quiet',remote,sha+':'+ref,network=True)
        else:
            sha = git('rev-parse','HEAD')
            git('push','--quiet',remote,'HEAD:'+ref,network=True)
        check(git('ls-remote',remote,ref,network=True).split()[0] == sha, 'Remote verification failed')
    return {'project_id': project, 'commit_sha': sha}


def push(root, project, origin, update=None):
    """Fallback for Sites hosts without the native source workflow helper, and the only path for updates."""
    tree = personalize(project, origin)
    check(all((root / name).read_text(encoding='utf-8') == body for name,body in tree.items()),
          'Installation source has changed since preparation')
    if origin != 'pending':
        run(['python3', 'scripts/materials.py', '--check'], root)
    files = sorted([*tree, *(GENERATED if origin != 'pending' else [])])
    return publish_source(root, files, project, origin, *access(project), update)


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    subs = cli.add_subparsers(dest='op',required=True)
    subs.add_parser('preflight')
    for cmd in ('prepare','push','inspect'):
        p = subs.add_parser(cmd)
        if cmd == 'push':
            p.add_argument('--approved-commit')
            p.add_argument('--replace-source',action='store_true')
        for key in ('directory','project-id','origin'):
            p.add_argument('--'+key,required=True)
    args = cli.parse_args()
    try:
        if args.op == 'preflight':
            output = preflight()
        else:
            fn = {'prepare': build, 'push': push, 'inspect': inspect}[args.op]
            extra = [{'commit': args.approved_commit, 'replace': args.replace_source}] if getattr(args,'approved_commit',None) else []
            output = fn(Path(args.directory).absolute(), args.project_id, args.origin, *extra)
        print(json.dumps(output,ensure_ascii=False))
    except (ValueError, KeyError, OSError, subprocess.SubprocessError, IndexError) as exc:
        reason = str(exc) if type(exc) is ValueError else type(exc).__name__
        print('Ieum installer stopped: ' + reason, file=sys.stderr)
        sys.exit(1)
