"""Build a portable skill. Only explicitly listed UTF-8 application sources are distributed."""
import argparse
import hashlib
import io
import json
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / 'skills/ieum-install'
OUTPUT = ROOT / 'downloads/ieum-install.zip'
FILES = (
    '.gitignore', 'package.json', 'package-lock.json', 'drizzle.config.ts', 'db/schema.ts',
    'scripts/build.mjs', 'scripts/materials.py', 'shared/classify.js', 'shared/guide.json',
    'ui/index.html', 'ui/style.css', 'ui/app.js', 'ui/prompts.json',
    'skills/ieum/SKILL.md', 'skills/ieum/agents/openai.yaml',
    'skills/ieum-pickle/SKILL.md', 'skills/ieum-duet/SKILL.md',
    'skills/ieum-muse/SKILL.md', 'skills/ieum-dots/SKILL.md',
    'worker/index.js', 'worker/bridge.js', 'worker/muse.js', 'worker/workflow.js', 'worker/coordination.js',
    'worker/oauth.js', 'worker/claude-client.json',
    'test/duet-oauth.test.mjs', 'test/muse-trial.test.mjs', 'test/ieum.test.mjs',
    'test/workflow.test.mjs', 'test/coordination.test.mjs', 'test/installation.test.mjs',
)
SKILL_FILES = ('SKILL.md', 'agents/openai.yaml', 'scripts/install.py', 'scripts/provision.mjs',
               'references/native.md')


def template():
    paths = set(FILES)
    for pattern in ('drizzle/[0-9][0-9][0-9][0-9]_*.sql', 'drizzle/meta/[0-9][0-9][0-9][0-9]_snapshot.json',
                    'drizzle/meta/_journal.json'):
        paths.update(p.relative_to(ROOT).as_posix() for p in ROOT.glob(pattern))
    # Both a configured distribution Site and a portable checkout must ship the same neutral template.
    issuer = re.search(r"^const oauthIssuer = '(https://[a-z0-9.-]+)';", (ROOT / 'worker/oauth.js').read_text(), re.M)
    if not issuer:
        raise ValueError('Missing issuer')
    tree = {}
    for name in sorted(paths):
        p = ROOT / name
        if p.is_symlink() or p.resolve() != p:
            raise ValueError('Unexpected link in source')
        tree[name] = p.read_text(encoding='utf-8').replace(issuer.group(1), 'https://ieum.example.invalid')
    result = json.dumps(tree, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    if re.search(rb'(?i)https://[a-z0-9.-]+\.chatgpt(?:-team)?\.site|appgprj_[a-z0-9]{12,}|(?:ghp_|sk-|ieum_|ia_|imwa_)[a-z0-9]{36,}|BEGIN .*?PRIVATE KEY-----',result):
        raise ValueError('Remove live Site identifiers or credentials before packaging')
    return result


def pack():
    src = template()
    digest = hashlib.sha256(src).hexdigest()
    data = {name: (HERE / name).read_bytes() for name in SKILL_FILES}
    data['scripts/install.py'] = data['scripts/install.py'].replace(b'__SOURCE_SHA256__', digest.encode())
    data['assets/source.json'] = src
    data['assets/SHA256SUMS'] = ''.join(
        f'{hashlib.sha256(data[name]).hexdigest()}  {name}\n' for name in sorted(data)
    ).encode()
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w') as archive:
        for name in sorted(data):
            entry = zipfile.ZipInfo('ieum-install/' + name)
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data[name])
    return output.getvalue()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    built = pack()
    if not OUTPUT.exists() or OUTPUT.read_bytes() != built:
        if args.check:
            raise SystemExit('Rebuild downloads/ieum-install.zip with python3 scripts/package-installer.py')
        OUTPUT.parent.mkdir(exist_ok=True)
        OUTPUT.write_bytes(built)
        print('Updated', OUTPUT.name)
