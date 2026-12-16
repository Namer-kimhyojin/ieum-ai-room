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
    'test/connection-check.test.mjs','test/autonomy.test.mjs','test/autonomy-ui.test.mjs','test/auto-docs.test.mjs',
    'worker/autonomy.js','worker/claude-wake.js','worker/metrics.js','shared/auto-docs.js',
    'ui/autonomy.js','ui/autonomy.css','ui/auto-download.js','test/metrics.test.mjs','test/claude-wake.test.mjs',
    'worker/recovery.js','test/automation-recovery.test.mjs','test/automation-recovery-ui.test.mjs','worker/guidance.js','worker/live.js','ui/live.css','ui/live.js','ui/pulse.js',
    'worker/thread.js','worker/mcp-events.js',
    'test/live.test.mjs','test/live-ui.test.mjs','test/pulse.test.mjs','test/thread.test.mjs','test/mcp-events.test.mjs',
    'test/duet-auto.test.mjs','test/debate-parallel.test.mjs','test/guidance.test.mjs',
    'worker/rest-poll.js','test/rest-poll.test.mjs','test/rest-native.test.mjs','test/rest-ui.test.mjs',
    'worker/automation.js','worker/automation-queue.js','ui/automation.js','ui/automation.css',
    'test/automation-integrated.test.mjs','test/automation-wiring.test.mjs','test/automation-ui.test.mjs','test/automation-queue.test.mjs',
    'ui/debate-report.js','ui/debate-report.css','ui/debate-sources.css','test/debate-report.test.mjs',
    'shared/debate.js','worker/debate.js','worker/debate-files.js','worker/debate-delivery.js','worker/duet-debate.js',
    'ui/debate.js','ui/debate.css','ui/debate-handoff.js','ui/debate-files.js','ui/debate-files.css',
    'test/debate-moderation.test.mjs','test/debate-chair-flow.test.mjs',
    'test/debate-conclusions.test.mjs','test/debate-rules.test.mjs','test/debate-flow.test.mjs','test/debate-files.test.mjs',
    'test/debate-library-ui.test.mjs','test/debate-handoff.test.mjs','test/debate-ui.test.mjs',
    'shared/plan.js','shared/compose.js','shared/documents.js','shared/notice.js',
    'shared/assignment.mjs','ui/assignment-check.js','test/assignment-check.test.mjs',
    'scripts/check-roundtrip.py','test/roundtrip.test.mjs',
    'shared/pilot.mjs','ui/pilot.js','test/production-pilot.test.mjs',
    'test/hangul.test.mjs','test/poster.test.mjs','test/presentation.test.mjs',
    'shared/hangul.js','shared/presentation.js','shared/poster.js',
    'test/project-list.test.mjs','test/project-continuity.test.mjs',
    'test/project-fixture.mjs','test/rehearsal.test.mjs','scripts/assess-assignments.mjs','test/assignment-audit.test.mjs',
    'worker/projects.js','worker/steps.js','ui/compose.js','ui/compose.css',
    'scripts/assess-pilot.mjs','test/pilot.test.mjs','test/compose-ui.test.mjs',
    'test/notice.test.mjs','test/plan.test.mjs','test/documents.test.mjs','test/projects.test.mjs','test/steps.test.mjs',
    'ui/index.html', 'ui/style.css', 'ui/app.js', 'ui/prompts.json', 'ui/connection-check.js',
    'skills/ieum/SKILL.md', 'skills/ieum/agents/openai.yaml',
    'skills/ieum-pickle/SKILL.md', 'skills/ieum-duet/SKILL.md',
    'skills/ieum-muse/SKILL.md', 'skills/ieum-dots/SKILL.md',
    'worker/index.js', 'worker/bridge.js', 'worker/muse.js', 'worker/workflow.js', 'worker/coordination.js',
    'worker/files.js', 'worker/extract.js', 'worker/drive.js',
    'worker/oauth.js', 'worker/claude-client.json',
    'test/duet-oauth.test.mjs', 'test/muse-trial.test.mjs', 'test/ieum.test.mjs',
    'test/workflow.test.mjs', 'test/coordination.test.mjs', 'test/installation.test.mjs',
    'test/files.test.mjs', 'test/extract.test.mjs', 'test/drive.test.mjs',
)
SKILL_FILES = ('SKILL.md', 'agents/openai.yaml', 'scripts/install.py', 'scripts/provision.mjs',
               'references/native.md')
PRIVATE = re.compile(
    rb'https://[a-z0-9.-]+\.chatgpt(?:-team)?\.site|appgprj_[a-z0-9_-]{12,}|'
    rb'(?:ghp_|sk-|ieum_|irp_|ia_|imwa_)[a-z0-9]{36,}|BEGIN [^\n]*?PRIVATE KEY-----|'
    rb'(?:GOCSPX-|ya29\.|1//)[a-zA-Z0-9._-]{16,}|\d{8,}-[a-z0-9_-]+\.apps\.googleusercontent\.com',
    re.I,
)


def template():
    paths = set(FILES)
    if (ROOT / 'ui/files.js').is_file():
        paths.add('ui/files.js')
    # Never pick up a local backup or a database export via a wildcard.
    journal = 'drizzle/meta/_journal.json'
    paths.add(journal)
    for index, item in enumerate(json.loads((ROOT / journal).read_text(encoding='utf-8'))['entries']):
        tag = item['tag']
        if item['idx'] != index or not re.fullmatch(f'{index:04d}_[a-zA-Z0-9_]+', tag):
            raise ValueError('Unexpected migration in journal')
        paths.update((f'drizzle/{tag}.sql', f'drizzle/meta/{index:04d}_snapshot.json'))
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
    if PRIVATE.search(result):
        raise ValueError('Remove live Site identifiers or credentials before packaging')
    return result


def pack():
    src = template()
    digest = hashlib.sha256(src).hexdigest()
    data = {}
    for name in SKILL_FILES:
        path = HERE / name
        if path.resolve() != path:
            raise ValueError('Unexpected link in installation skill')
        data[name] = path.read_bytes()
        if PRIVATE.search(data[name]):
            raise ValueError('Remove live Site identifiers or credentials from installation skill')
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
