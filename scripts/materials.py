"""Render the same setup content and prompts as the site and build a reproducible skill download."""
from io import BytesIO
from pathlib import Path
import argparse
import json
import re
import zipfile

ROOT = Path(__file__).resolve().parent.parent
BASE = 'https://ieum.example.invalid'
GUIDE = json.loads((ROOT / 'shared/guide.json').read_text())
PROMPTS = json.loads((ROOT / 'ui/prompts.json').read_text())
SKILL = ROOT / 'skills/ieum'
ROLES = ('pickle', 'duet', 'muse', 'dots', 'gemini', 'grok')


def manual():
    g, p = GUIDE, PROMPTS
    parts = []

    def add(*items):
        parts.extend(items)

    def numbered(items):
        return '\n'.join(f'{i}. {s}' for i, s in enumerate(items, 1))

    def section(title, lines):
        add('## ' + title)
        for name, body in lines:
            add('### ' + name, body)

    def snippet(role, key, title=None):
        text = p[role].get(key)
        if text:
            add('**' + (title or g['roleLabels'][key]) + '**', '```text\n' + text + '\n```')

    add('# 이음 AI 협업실 사용 안내', g['intro'],
        f'[내 협업실]({BASE}/room) · [협업 운영]({BASE}/room#operations) · [앱별 안내]({BASE}/guide) · [비서 입장]({BASE}/agent) · [체험판]({BASE}/demo)',
        g['privacy'], '## 처음 시작하기', numbered(g['start']),
        '## 업무 등록 방식',
        '| 방식 | 등록 주체 | 진행 방법 | 다음 업무 |\n|---|---|---|---|\n' +
        '\n'.join('| ' + ' | '.join(row) + ' |' for row in g['modes']))
    section('업무 배정과 최종 보고', g['workflow'])
    add('### 순차 협업 예시', '피클 대화에 보내면 실제 업무함에 등록될 수 있습니다. 체험만 하려면 웹 체험판을 이용하세요.',
        '```text\n' + g['example'] + '\n```', g['run'],
        '## 비서별 설정 순서', g.get('setupFlow', {}).get('intro', ''), g.get('setupFlow', {}).get('secret', ''),
        '\n'.join(f"- **{g['roles'][r]['name']} · {g['setupFlow']['roles'][r]['way']}**  " +
                  ' → '.join(s['title'] for s in g['setupFlow']['roles'][r]['steps']) for r in ROLES if r in g.get('setupFlow', {}).get('roles', {})),
        '## 비서별 권장 방식', f'[협업 운영]({BASE}/room#operations)에서 **맞춤 지침 → 지침 전문 → 지침 복사**를 한 번 보내세요. 설정만 다시 요청할 때는 앱별 권장 문구를 사용하세요. 설정 요청은 앱의 권한 범위에서만 실행됩니다.',
        '\n'.join(f"- **{g['roles'][r]['name']} · {p[r]['method']}**  {p[r]['support']}" for r in ROLES),
        '## 대안 · 정기 통합 조회', g['timing'],
        '\n'.join(f"- **{time} · {g['roles'][role]['name']}**  {description} [{name}]({url})"
                  for role, time, name, url, description in g['schedule']), g['check'], g['limits'],
        '## ChatGPT와 Codex에 설치하기', numbered(g['install']),
        f'[사용 스킬 ZIP]({BASE}/skill.zip) · [최신 안내서]({BASE}/setup.md)',
        '### 역할별 스킬 ZIP',
        '이음이 접속한 비서에게 최신 지침을 제공합니다. 스킬을 따로 가져올 수 있는 앱에서만 필요한 파일을 선택하세요.',
        ' · '.join(f"[{g['roles'][role]['name']} 스킬 ZIP]({BASE}/skills/ieum-{role}.zip)" for role in ROLES),
        '## 앱별 연결과 복사용 문구',
        '필요한 문구만 해당 앱에 한 번씩 보내세요. 이미 설정한 연결이나 예약은 중복 등록하지 마세요.')
    for role, r in g['roles'].items():
        add(f"### [{r['name']} · {r['method']}]({BASE}/guide#{role})", numbered(r['steps']), r['verification'])
        flow = g.get('setupFlow', {}).get('roles', {}).get(role)
        if flow:
            # 화면의 ‘설정 순서’와 같은 단계: 준비물 → 단계(할 일 · 예) → 안 될 때
            add(f"#### {r['name']} 설정 순서 · {flow['way']}", '**준비물** ' + flow['ready'],
                numbered(f"**{s['title']}** {s['do']}  \n   {s['example']}" for s in flow['steps']),
                '안 될 때 · 대안\n' + '\n'.join('- ' + a for a in flow['alt']),
                f"[공식 안내]({flow['help']})")
        if role == 'duet':
            add('[Claude 맞춤 커넥터](https://claude.ai/customize/connectors)')
        if role == 'dots':
            add('[닷츠 열기](https://chatgpt.com/dots)')
        if role == 'muse':
            snippet(role, 'oauthWork')
            snippet(role, 'oauthCheck')
        else:
            snippet(role, 'checkMcp')
        snippet(role, 'recommended')
        if role == 'duet':
            # 설정 순서 2단계(루틴 만들기) · 5단계(업무 지침으로 교체)에 붙여 넣는 원문
            snippet(role, 'routineCheck', '시험 문구')
            snippet(role, 'routineWork', '업무 처리 문구')
        if role in ('pickle', 'dots'):
            snippet(role, 'recommendedKey', '키 경로 메시지(전용 조회 키를 쓸 때만)')
        snippet(role, 'workMcp')
        if role == 'muse':
            snippet(role, 'runManual')
        if role == 'pickle':
            add('제목과 원문을 바꾸세요. 담당을 생략하면 자동 배정되고 기본은 병렬 처리입니다. 순차 검토가 필요할 때만 요청하세요.')
            snippet(role, 'assign')
        snippet(role, 'runAccount' if role == 'dots' else 'runOnce')
        snippet(role, 'scheduleMcp')
    section('문제 해결과 연결 해제', g['faq'])
    add('## 다른 연결 방법', '### 뮤즈 상태 조회 시험', g['trial'])
    snippet('muse', 'oauthTrial')
    add('### 외부 MCP 키', g['key'], BASE + '/bridge')
    for role in ('duet', 'muse', 'dots', 'gemini', 'grok'):
        add('#### ' + g['roles'][role]['name'], p[role]['setupExternal'])
        snippet(role, 'checkExternal', '전용 키 연결 확인')
        snippet(role, 'workExternal')
        snippet(role, 'scheduleExternal')
    add('### 전용 브라우저', g['browser'], g['exercise'])
    for role, r in g['roles'].items():
        add('#### ' + r['name'], p[role]['setup'])
        snippet(role, 'trial')
        snippet(role, 'report')
        snippet(role, 'routine')
    body = '\n\n'.join(parts) + '\n'
    if BASE.endswith('.invalid'):
        body = body.replace(BASE + '/skills/ieum-', '../../../downloads/ieum-')
        body = re.sub(r'\[([^]]+)\]\(https://[^)]+\)', r'\1', body)
        body = body.replace(BASE, '{내 협업실 주소}')
        body = '> 저장소의 예시 문서입니다. [설치 안내](../../../docs/installation.md)를 따라 설치하면 내 주소가 적용된 문서와 사용 스킬을 받을 수 있습니다.\n\n' + body
    return body.encode()


def skill_archive(name, files):
    buf = BytesIO()
    with zipfile.ZipFile(buf, 'w') as archive:
        for path, data in files.items():
            item = zipfile.ZipInfo(name + '/' + path)
            item.create_system = 3
            item.compress_type = zipfile.ZIP_DEFLATED
            item.external_attr = 0o100644 << 16
            archive.writestr(item, data)
    return buf.getvalue()


def contents():
    doc = manual()
    files = {name: (SKILL / name).read_bytes() for name in ('SKILL.md', 'agents/openai.yaml')}
    files['references/setup.md'] = doc
    result = {SKILL / 'references/setup.md': doc, ROOT / 'ui/skill.zip': skill_archive('ieum', files)}
    for role in ROLES:
        name = 'ieum-' + role
        source = (ROOT / 'skills' / name / 'SKILL.md').read_bytes()
        result[ROOT / 'downloads' / (name + '.zip')] = skill_archive(name, {'SKILL.md': source})
    # Cloudflare install skill (Claude Code): /guide, README and /skills/ieum-install-cf.zip serve this file.
    cf = ROOT / 'skills/ieum-install-cf'
    if (cf / 'SKILL.md').exists():
        files = {p.relative_to(cf).as_posix(): p.read_bytes() for p in sorted(cf.rglob('*')) if p.is_file()}
        result[ROOT / 'downloads/ieum-install-cf.zip'] = skill_archive('ieum-install-cf', files)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    for path, data in contents().items():
        if not path.exists() or path.read_bytes() != data:
            if args.check:
                raise SystemExit(f"Refresh {path.name} with python3 scripts/materials.py")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            print('Updated', path.name)
