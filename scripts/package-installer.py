"""Build the one installation skill (Cloudflare and ChatGPT Sites). Only explicitly listed UTF-8 application sources are distributed."""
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
# Every file scripts/build.mjs reads, the tests shipped with it and their helpers.
# Keep this explicit: no wildcard may pick up backups, local settings or credentials.
# Not shipped: wrangler.toml, .dev.vars, ieum-install.json, daemon/, scripts/dots-poll/, node_modules, dist,
# generated files (ui/skill.zip, skills/ieum/references/setup.md, downloads/*.zip) and Cloudflare-only tests.
FILES = (
    '.gitignore', 'package.json', 'package-lock.json', 'drizzle.config.ts', 'db/schema.ts',
    'drizzle-files/0000_files.sql',
    'scripts/build.mjs', 'scripts/guidance-edition.mjs', 'scripts/room-skills.mjs', 'scripts/materials.py', 'scripts/check-roundtrip.py',
    'scripts/assess-assignments.mjs', 'scripts/assess-pilot.mjs',
    # shared modules
    'shared/guide.json', 'shared/capabilities.json', 'shared/capabilities.js', 'shared/classify.js', 'shared/plan.js', 'shared/compose.js', 'shared/documents.js',
    'shared/notice.js', 'shared/hangul.js', 'shared/mece.js', 'shared/presentation.js', 'shared/poster.js', 'shared/debate.js',
    'shared/auto-docs.js', 'shared/report-doc.js', 'shared/brief.js', 'shared/vault-note.js', 'shared/vault-shape.js', 'shared/course-ways.js', 'shared/field.js', 'shared/assignment.mjs', 'shared/pilot.mjs', 'shared/node-install.ps1', 'shared/connect-release.json',
    # worker modules (same order as scripts/build.mjs)
    'worker/index.js', 'worker/role-keys.js', 'worker/projects.js', 'worker/steps.js', 'worker/workflow.js', 'worker/coordination.js',
    'worker/files.js', 'worker/chatgpt.js', 'worker/extract.js', 'worker/drive.js', 'worker/social.js', 'worker/social-x.js', 'worker/content.js', 'worker/content-stages.js', 'worker/content-level.js', 'worker/content-flow.js', 'worker/share.js', 'worker/refine.js', 'worker/course.js', 'worker/field.js', 'worker/recovery.js', 'worker/guidance.js',
    'worker/live.js', 'worker/thread.js', 'worker/mcp-events.js', 'worker/rest-poll.js', 'worker/automation.js',
    'worker/automation-queue.js', 'worker/debate.js', 'worker/debate-files.js', 'worker/debate-delivery.js',
    'worker/duet-debate.js', 'worker/bridge.js', 'worker/claude-client.json', 'worker/oauth.js', 'worker/muse.js',
    'worker/metrics.js', 'worker/claude-wake.js', 'worker/autonomy.js', 'worker/access-auth.js',
    'worker/d1-bucket.js', 'worker/passkey.js', 'worker/security.js', 'worker/lockdown.js', 'worker/login-page.js', 'worker/connect.js', 'worker/rest-v2.js',
    'worker/dots-cloud.js', 'worker/storage.js', 'worker/line.js', 'worker/plan.js', 'worker/deliverables.js', 'worker/devices.js', 'worker/runner.js', 'worker/autorun.js', 'worker/role-switch.js', 'worker/pause.js', 'worker/care.js', 'worker/manager.js', 'worker/vault.js', 'worker/knowledge.js', 'worker/maintenance.js', 'worker/release.js', 'worker/push.js', 'worker/usage.js', 'ui/push.js', 'ui/usage.js', 'ui/pause.js', 'ui/care.js', 'ui/storage.js', 'ui/push-sw.js', 'ui/guide.js', 'ui/guide.css',
    # web page
    'ui/index.html', 'ui/chatgpt-board.html', 'ui/prompts.json', 'ui/app.js', 'ui/compose.js', 'ui/pilot.js',
    'ui/assignment-check.js', 'ui/connection-check.js', 'ui/auto-download.js', 'ui/automation.js', 'ui/qr.js', 'ui/easy.js', 'ui/easy.css',
    'ui/autonomy.js', 'ui/live.js', 'ui/pulse.js', 'ui/debate.js', 'ui/debate-files.js', 'ui/debate-handoff.js',
    'ui/debate-report.js', 'ui/security.js', 'ui/style.css', 'ui/compose.css', 'ui/debate.css', 'ui/debate-files.css',
    'ui/debate-report.css', 'ui/debate-sources.css', 'ui/automation.css', 'ui/autonomy.css', 'ui/live.css', 'ui/security.css', 'ui/rich.js', 'ui/vault.js', 'ui/results.js', 'ui/notes.js', 'ui/course.js', 'ui/field.js', 'ui/content.js', 'ui/content.css', 'ui/shell.css', 'ui/jobs.css', 'ui/connect.css', 'ui/ops.css', 'ui/help.css', 'ui/help.js', 'ui/home.css', 'ui/office.js', 'ui/office.css', 'ui/scene3d.js', 'ui/stage.js', 'ui/stage.css', 'ui/course.css', 'ui/field.css', 'ui/ask.js', 'ui/knowledge.js',
    # usage and role skills
    'skills/ieum/SKILL.md', 'skills/ieum/agents/openai.yaml', 'skills/ieum/references/connect.md',
    'skills/ieum-pickle/SKILL.md', 'skills/ieum-duet/SKILL.md', 'skills/ieum-muse/SKILL.md', 'skills/ieum-dots/SKILL.md', 'skills/ieum-gemini/SKILL.md', 'skills/ieum-grok/SKILL.md',
    # tests run by the installer in the generated project
    'test/project-fixture.mjs',
    'test/help-page.test.mjs',
    'test/access-auth.test.mjs', 'test/assignment-audit.test.mjs', 'test/assignment-check.test.mjs',
    'test/auto-docs.test.mjs', 'test/automation-integrated.test.mjs', 'test/automation-queue.test.mjs',
    'test/automation-recovery-ui.test.mjs', 'test/automation-recovery.test.mjs', 'test/automation-ui.test.mjs',
    'test/automation-wiring.test.mjs', 'test/autonomy-ui.test.mjs', 'test/autonomy.test.mjs',
    'test/chatgpt-site.test.mjs', 'test/release.test.mjs', 'test/claude-wake.test.mjs', 'test/compose-ui.test.mjs', 'test/connect-chatgpt.test.mjs',
    'test/connect-installer.test.mjs', 'test/connect-pair.test.mjs', 'test/connect.test.mjs', 'test/connection-check.test.mjs',
    'test/coordination.test.mjs', 'test/mece.test.mjs', 'test/debate-chair-flow.test.mjs', 'test/debate-conclusions.test.mjs',
    'test/debate-files.test.mjs', 'test/debate-flow.test.mjs', 'test/debate-handoff.test.mjs',
    'test/debate-library-ui.test.mjs', 'test/debate-moderation.test.mjs', 'test/debate-parallel.test.mjs',
    'test/debate-report.test.mjs', 'test/debate-rules.test.mjs', 'test/debate-ui.test.mjs',
    'test/documents.test.mjs', 'test/dots-cloud.test.mjs', 'test/line.test.mjs', 'test/drive.test.mjs', 'test/onedrive.test.mjs', 'test/meta-fixture.mjs', 'test/social.test.mjs', 'test/content.test.mjs', 'test/content-ui.test.mjs', 'test/rich.test.mjs', 'test/duet-auto.test.mjs',
    'test/duet-oauth.test.mjs', 'test/extract.test.mjs', 'test/files-d1.test.mjs', 'test/files.test.mjs', 'test/file-changes.test.mjs', 'test/answer-brief.test.mjs',
    'test/guidance.test.mjs', 'test/hangul.test.mjs', 'test/ieum.test.mjs', 'test/jobs-ui.test.mjs', 'test/installation.test.mjs',
    'test/live-ui.test.mjs', 'test/live.test.mjs', 'test/lockdown.test.mjs', 'test/mcp-events.test.mjs', 'test/metrics.test.mjs',
    'test/muse-trial.test.mjs', 'test/notice.test.mjs', 'test/pilot.test.mjs',
    'test/plan.test.mjs', 'test/reads.test.mjs', 'test/poster.test.mjs', 'test/presentation.test.mjs', 'test/production-pilot.test.mjs',
    'test/project-continuity.test.mjs', 'test/project-list.test.mjs', 'test/projects.test.mjs',
    'test/pulse.test.mjs', 'test/rehearsal.test.mjs', 'test/rest-native.test.mjs', 'test/rest-poll.test.mjs', 'test/rest-v2.test.mjs', 'test/role-keys.test.mjs',
    'test/rest-ui.test.mjs', 'test/roundtrip.test.mjs', 'test/security.test.mjs', 'test/security-ui.test.mjs', 'test/setup-flow.test.mjs', 'test/steps.test.mjs', 'test/thread.test.mjs',
    'test/workflow.test.mjs', 'test/devices.test.mjs', 'test/autorun.test.mjs', 'test/runner.test.mjs', 'test/route-test.test.mjs', 'test/ui-server-contract.test.mjs',
    'test/deliverables.test.mjs', 'test/result-maker.test.mjs', 'test/capabilities.test.mjs', 'test/role-switch.test.mjs', 'test/pause.test.mjs', 'test/care.test.mjs', 'test/vault.test.mjs', 'test/knowledge.test.mjs', 'test/knowledge-ui.test.mjs', 'test/vault-note.test.mjs', 'test/vault-shape.test.mjs', 'test/vault-ui.test.mjs', 'test/office.test.mjs', 'test/manage.test.mjs', 'test/manage-edge.test.mjs', 'test/manage-final.test.mjs', 'test/term.test.mjs', 'test/term-ui.test.mjs', 'test/main.test.mjs', 'test/main-ui.test.mjs', 'test/ask.test.mjs', 'test/manage-fixture.mjs', 'test/content-stages.test.mjs', 'test/content-guard.test.mjs', 'test/content-guard-fixture.mjs', 'test/content-photos.test.mjs', 'test/content-words.test.mjs', 'test/content-quality.test.mjs', 'test/content-answers.test.mjs', 'test/content-draft.test.mjs', 'test/content-robot.mjs', 'test/content-flow.test.mjs', 'test/content-trio.test.mjs', 'test/share.test.mjs', 'test/refine.test.mjs', 'test/course.test.mjs', 'test/field.test.mjs', 'test/course-ui.test.mjs', 'test/field-ui.test.mjs', 'test/social-x.test.mjs', 'test/x-fixture.mjs', 'test/debate-pass.test.mjs', 'test/gemini.test.mjs', 'test/grok.test.mjs', 'test/guide-page.test.mjs',
    'test/pickle-signals.test.mjs',
    'test/room-ui.test.mjs', 'test/stage.test.mjs',
)
# Tests that only make sense in this repository or on Cloudflare: wrangler.toml, the installer skill itself,
# or the passkey sign-in (IEUM_AUTH=passkey) against the neutral template origin. Sites signs the owner in.
REPO_ONLY_TESTS = ('test/guidance-edition.test.mjs', 'test/agent-entry.test.mjs', 'test/issue-fix.test.mjs', 'test/issue-fix-server.test.mjs', 'test/home-ui.test.mjs', 'test/easy-connect.test.mjs', 'test/connect-sites.test.mjs', 'test/passkey-phone.test.mjs', 'test/connect-skill.test.mjs', 'test/d1-bucket.test.mjs', 'test/installer-host.test.mjs', 'test/installer-update.test.mjs', 'test/update-cloudflare.test.mjs', 'test/passkey.test.mjs', 'test/github-update.test.mjs', 'test/setup-code.test.mjs', 'test/install-cloudflare.test.mjs', 'test/install-guide.test.mjs', 'test/setup-window.test.mjs', 'test/pc-update.test.mjs', 'test/rollback.test.mjs',
    'test/consent-page.test.mjs', 'test/duet-key.test.mjs')
MIGRATION = re.compile(r'(\d{4})_[a-z0-9_]+\.sql')
BREAKPOINT = '--> statement-breakpoint'
SKILL_FILES = ('SKILL.md', 'agents/openai.yaml', 'scripts/install.py', 'scripts/provision.mjs',
               'references/cloudflare.md', 'references/sites.md', 'references/native.md', 'references/update.md')
PRIVATE = re.compile(
    rb'https://[a-z0-9.-]+\.chatgpt(?:-team)?\.site|appgprj_[a-z0-9_-]{12,}|'
    rb'(?:ghp_|sk-|ieum_|irp_|ia_|imwa_)[a-z0-9]{36,}|BEGIN [^\n]*?PRIVATE KEY-----|'
    rb'(?:GOCSPX-|ya29\.|1//)[a-zA-Z0-9._-]{16,}|\d{8,}-[a-z0-9_-]+\.apps\.googleusercontent\.com|'
    # A real Cloudflare room address (예: ieum.myname.workers.dev). Only the neutral examples may ship.
    rb'\b(?!ieum\.example\.workers\.dev)[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*\.workers\.dev\b',
    re.I,
)


def migrations():
    """Every drizzle/NNNN_name.sql in strict numeric order. The journal must list exactly the same files.
    wrangler applies every *.sql in drizzle/, so a misnamed one would reach Cloudflare but not Sites: refuse it."""
    sql = [p.name for p in (ROOT / 'drizzle').iterdir() if p.is_file() and p.name.lower().endswith('.sql')]
    odd = sorted(name for name in sql if not MIGRATION.fullmatch(name))
    if odd:
        raise ValueError('Rename to NNNN_lower_snake.sql (e.g. 0036_add_index.sql): ' + ', '.join(odd))
    names = sorted(sql)
    if not names or any(int(MIGRATION.fullmatch(name).group(1)) != index for index, name in enumerate(names)):
        raise ValueError('Migrations must be numbered 0000, 0001, ... without gaps or duplicates')
    entries = json.loads((ROOT / 'drizzle/meta/_journal.json').read_text(encoding='utf-8'))['entries']
    if [(e['idx'], e['tag'] + '.sql') for e in entries] != list(enumerate(names)):
        raise ValueError('Update drizzle/meta/_journal.json to list every migration in order')
    if any(not b['when'] > a['when'] for a, b in zip(entries, entries[1:])):
        raise ValueError('Journal timestamps must increase')
    return names


def statements(text):
    """Hand-written multi-statement migrations get drizzle breakpoints so every runner applies each statement.
    Only lines are inserted. Comments and SQL stay as they are; wrangler reads the marker as a comment."""
    text = text.replace('\r\n', '\n')
    if BREAKPOINT in text:
        return text
    lines = text.split('\n')
    code = [('' if line.lstrip().startswith('--') else line) for line in lines]
    if 'TRIGGER' in text.upper() or any(';' in c and (c.count(';') != 1 or not c.rstrip().endswith(';')) for c in code):
        raise ValueError('Split this migration with ' + BREAKPOINT + ' by hand')
    ends = [i for i, c in enumerate(code) if c.rstrip().endswith(';')]
    out = []
    for i, line in enumerate(lines):
        out.append(line)
        if i in ends and any(c.strip() for c in code[i + 1:]):
            out.append(BREAKPOINT)
    return '\n'.join(out)


def template():
    paths = set(FILES)
    if (ROOT / 'ui/files.js').is_file():
        paths.add('ui/files.js')
    # Never pick up a local backup or a database export via a wildcard.
    journal = 'drizzle/meta/_journal.json'
    paths.add(journal)
    sql = {'drizzle/' + name for name in migrations()}
    paths.update(sql)
    # Snapshots only serve drizzle-kit generate. Ship the ones that exist; installation does not read them.
    for index in range(len(sql)):
        snapshot = f'drizzle/meta/{index:04d}_snapshot.json'
        if (ROOT / snapshot).is_file():
            paths.add(snapshot)
    # Both a configured distribution Site and a portable checkout must ship the same neutral template.
    issuer = re.search(r"^const oauthIssuer = '(https://[a-z0-9.-]+)';",
                       (ROOT / 'worker/oauth.js').read_text(encoding='utf-8'), re.M)
    if not issuer:
        raise ValueError('Missing issuer')
    tree = {}
    for name in sorted(paths):
        p = ROOT / name
        if p.is_symlink() or p.resolve() != p:
            raise ValueError('Unexpected link in source')
        body = p.read_text(encoding='utf-8').replace(issuer.group(1), 'https://ieum.example.invalid')
        tree[name] = statements(body) if name in sql else body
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
        # Same bytes on every checkout, whatever the local line-ending setting.
        data[name] = path.read_bytes().replace(b'\r\n', b'\n')
        if PRIVATE.search(data[name]):
            raise ValueError('Remove live Site identifiers or credentials from installation skill')
    # One connection guide for every skill: the usage skill keeps the original.
    data['references/connect.md'] = (ROOT / 'skills/ieum/references/connect.md').read_bytes().replace(b'\r\n', b'\n')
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
