"""Build a GitHub Pages site from the repository manuals. No remote content or credentials."""
from pathlib import Path
from html import escape
from html.parser import HTMLParser
from urllib.parse import unquote
import json
import re
import subprocess
import zipfile
import hashlib
import io

ROOT = Path(__file__).resolve().parents[1]
WWW = ROOT / 'website'
OUT = ROOT / 'dist/pages'
DOCS = {
    'cloudflare': ('Cloudflare 설치', '준비물, 직접 할 일, 업데이트, 명령어 설치'),
    'installation': ('ChatGPT 설치', '되는 계정, 주의할 점, 안 될 때'),
    'connections': ('비서 연결', '비서별 요금제와 연결 순서, 알림, 안전하게 끊기'),
    'user-guide': ('사용법', '결과 문서, 토론 방식, 문서 만들기, SNS에 올리기, 한도'),
    'troubleshooting': ('문제 해결', '증상별로 할 일을 정리한 표'),
    'architecture': ('아키텍처', '자료별 권한과 버전 관리, 담당자 사이의 업무 흐름을 살펴보세요.'),
    'development': ('개발과 운영', '빌드, 테스트, 패키지 생성과 배포 절차를 확인하세요.'),
    'design-cloudflare-unified': ('설계안', 'Cloudflare 통합 구조와 보안 설계 초안을 살펴보세요.'),
    'platform': ('설계안 · 환경 선택', 'Cloudflare·ChatGPT Sites·Claude 아티팩트 중 골라 설치하는 플랫폼과 사이트·커넥터 보완계획입니다.'),
    'design-onedrive': ('설계 · 파일 보관함', '원드라이브 ‘이음’ 폴더와 구글 드라이브를 연결하는 구조와 정한 이유입니다.'),
    'design-content': ('설계 · 콘텐츠 발행', '비서들이 만든 글을 승인한 뒤 인스타그램·쓰레드·페이스북에 한 번만 올리는 구조입니다.'),
    'collaboration-design': ('설계안 · MECE 협업', '참여자가 늘어도 효율이 떨어지지 않게 질문을 나누고 역할·관점·최종 정리를 정하는 규칙입니다.'),
}
# 문서에 쓸 수 있는 Workers 주소는 예시뿐이다. 실제 개인 주소가 들어가면 생성을 멈춘다.
EXAMPLE_HOSTS = {'ieum.내계정.workers.dev', 'ieum.example.workers.dev'}
REPO = 'https://github.com/Namer-kimhyojin/ieum-ai-room'
# 쉬운 쪽(website/pages)이 있는 문서는 자세한 문서를 {문서}-full.html로 낸다. 나머지는 만드는 사람용이라 이름을 그대로 쓴다.
EASY = {
    'index': ('이음', 'AI 여섯이 나눠 일하고 한 장으로 보고하는 나만의 협업실, 이음을 소개합니다.'),
    'cloudflare': ('설치하기', '설치 파일을 두 번 클릭해 내 Cloudflare 무료 계정에 이음을 설치하는 방법입니다.'),
    'installation': ('ChatGPT에 설치하기', 'ChatGPT 사용자가 이음을 설치하는 방법입니다.'),
    'connections': ('비서 연결하기', '피클, Claude, ChatGPT, Gemini, Grok, Meta AI를 이음에 연결하는 방법입니다.'),
    'user-guide': ('사용하기', '업무 맡기기, 토론, 문서 만들기, SNS에 올리기, 자료 공유를 그림으로 설명합니다.'),
    'troubleshooting': ('문제 해결', '비서가 답하지 않거나 로그인이 안 될 때 증상으로 찾아보세요.'),
    'more': ('자세한 문서', '꼭 알아 둘 조건과 한도를 표로 정리한 문서 목록입니다.'),
}
NAV = {'cloudflare':'설치', 'connections':'연결', 'user-guide':'사용', 'troubleshooting':'문제 해결', 'more':'자세한 문서'}
FULL = {k for k in EASY if k in DOCS}
files = {n:(WWW/n).read_bytes() for n in ('icon.svg','guide.css','guide.js')}
files |= {'img/'+f.name: f.read_bytes() for f in (WWW/'img').glob('*.webp')}
assert {f.stem for f in (WWW/'pages').glob('*.html')} == set(EASY), 'website/pages의 쪽과 EASY 목록이 다릅니다'
assert {f.stem for f in (WWW/'summary').glob('*.html')} == set(DOCS)-FULL, '만드는 사람용 문서마다 website/summary/{문서}.html 요약이 필요합니다'
files['.nojekyll'] = b''
files['downloads/ieum-install.zip'] = (ROOT/'downloads/ieum-install.zip').read_bytes()
# GitHub 자동 업데이트(Cloudflare 설치본): 사용자가 내 비공개 저장소에 올리는 워크플로 파일.
files['downloads/ieum-update.yml'] = (ROOT/'downloads/ieum-update.yml').read_bytes()
# ChatGPT Sites 협업실의 PC 연결 도구 설치·업데이트. 실행 파일은 GitHub 릴리스(shared/connect-release.json)에 있다.
# 협업실 설치 파일(더블클릭)과 그 설치 문구도 함께 올린다(scripts/install-guide.mjs).
for script in ('connect-guide.mjs', 'install-guide.mjs'):
    for name, body in json.loads(subprocess.run(['node', str(ROOT/'scripts'/script)], capture_output=True, check=True).stdout).items():
        files[name] = body.encode()
# 협업실이 새 버전을 알아채는 공개 파일. 바뀐 점은 README에서 가져온다.
VERSION_NOW = json.loads((ROOT/'package.json').read_text(encoding='utf-8'))['version']
readme = (ROOT/'README.md').read_text(encoding='utf-8')
news = re.search(r'## ' + re.escape(VERSION_NOW) + r'에서 바뀐 점\n(.*?)\n(?:이전 버전|## )', readme, re.S)
assert news, 'README에 이번 버전의 바뀐 점이 필요합니다'
notes = [re.sub(r'\*\*|`', '', x).strip() for x in re.findall(r'^- (.+)$', news[1], re.M)]
assert 1 <= len(notes) <= 5 and all(len(x) <= 160 for x in notes), 'README의 바뀐 점은 다섯 줄, 한 줄 160자까지입니다'
files['version.json'] = (json.dumps({'version': VERSION_NOW, 'tag': 'v'+VERSION_NOW,
    # ChatGPT Sites에서만 되는 기능은 따로 담아 Cloudflare 협업실에는 보이지 않게 한다.
    'changes': [x for x in notes if '(ChatGPT Sites 설치)' not in x],
    'sites': [x.replace('(ChatGPT Sites 설치)', '') for x in notes if '(ChatGPT Sites 설치)' in x]}, ensure_ascii=False, indent=1)+'\n').encode()
# 예전 Cloudflare 전용 주소로 받아도 같은 파일이 내려간다.
files['downloads/ieum-install-cf.zip'] = files['downloads/ieum-install.zip']
with zipfile.ZipFile(io.BytesIO(files['downloads/ieum-install.zip'])) as archive:
    assert archive.testzip() is None
    for line in archive.read('ieum-install/assets/SHA256SUMS').decode().splitlines():
        value, path = line.split('  ')
        body = archive.read('ieum-install/'+path)
        assert hashlib.sha256(body).hexdigest()==value
        assert not re.search(rb'https://[a-z0-9.-]+\.chatgpt(?:-team)?\.site', body)
for role in ('pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'):
    path = f'downloads/ieum-{role}.zip'
    entry = f'ieum-{role}/SKILL.md'
    files[path] = (ROOT / path).read_bytes()
    with zipfile.ZipFile(io.BytesIO(files[path])) as archive:
        assert archive.namelist() == [entry, f'ieum-{role}/references/connect.md'], path
        assert archive.read(entry).endswith((ROOT / 'skills' / entry).read_text().split('\n---\n', 1)[1].encode()), path
        for name in archive.namelist():
            # 공개용 스킬에는 실제 협업실 주소가 들어가면 안 된다. example.com은 보기에 쓰는 주소다.
            assert not re.search(r'https?://(?!`|ieum\.내계정\.workers\.dev|example\.com/)|appgprj_', archive.read(name).decode(), re.I), name

def page(key, title, desc, body, nav=None, full=''):
    links = ''.join(f'<a href="{k}.html"'+(' aria-current="page"' if k==nav else '')+f'>{name}</a>' for k,name in NAV.items())
    files[key+'.html'] = f'''<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<title>{escape(title)} · 이음 AI 협업실</title><meta name="description" content="{escape(desc)}">
<link rel="icon" href="icon.svg"><link rel="stylesheet" href="guide.css"><script defer src="guide.js"></script></head>
<body id="top"{f' data-full="{full}"' if full else ''}><a class="skip" href="#content">본문 바로가기</a>
<header><div class="wrap bar"><a class="brand" href="index.html"><img src="icon.svg" width="32" height="32" alt="">이음</a>
<nav aria-label="설명서">{links}</nav><a class="repo" href="{REPO}">GitHub</a></div></header>
<main class="wrap" id="content">{body}</main>
<footer><div class="wrap"><span>이음 {VERSION} 기준 설명서</span><a href="more.html">자세한 문서</a><a href="#top">맨 위로</a></div></footer>
</body></html>
'''.encode()

# 비서 그림은 협업실 화면(ui/app.js)의 것을 그대로 가져와 화면과 설명서가 어긋나지 않게 한다.
VERSION = json.loads((ROOT/'package.json').read_text())['version']
SETUP = f"{REPO}/releases/download/{json.loads((ROOT/'shared/connect-release.json').read_text())['tag']}/ieum-connect-setup.exe"
ICONS = dict(re.findall(r"^  (pickle|duet|muse|dots|gemini|grok|owner):\s*'(<[^']+)'", (ROOT/'ui/app.js').read_text(), re.M))
assert len(ICONS)==7, ICONS.keys()
def avatar(m):
    return f'<span class="av {m[1]}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{ICONS[m[1]]}</svg></span>'
def shot(m):
    """실제 화면 사진. 휴대폰에서는 휴대폰 화면(-m)을 보여 준다."""
    name, alt, caption = m[1].split('|')
    size = {}
    for tag, scale in (('',1.6),('-m',2)):
        data = files[f'img/{name}{tag}.webp']
        assert data[12:16]==b'VP8 ', name
        w, h = (int.from_bytes(data[i:i+2],'little') & 0x3fff for i in (26,28))
        size[tag] = f'width="{round(w/scale)}" height="{round(h/scale)}"'
    return (f'<figure class="shot"><picture><source media="(max-width:640px)" srcset="img/{name}-m.webp" {size["-m"]}>'
            f'<img src="img/{name}.webp" {size[""]} alt="{escape(alt)}" loading="lazy"></picture><figcaption>{escape(caption)}</figcaption></figure>')
def doclist(m):
    keys = [k for k in DOCS if (k in FULL)==(m[1]=='user')]
    return '<ul class="list">'+''.join(f'<li><a href="{k}{"-full" if k in FULL else ""}.html"><b>{DOCS[k][0]}</b><span>{DOCS[k][1]}</span></a></li>' for k in keys)+'</ul>'
def one_line_each(body):
    """쉬운 쪽은 한 문장을 한 줄에 둔다. 문장이 끝나면 줄을 바꾸고, 복사할 문장(pre)은 건드리지 않는다."""
    out, pre = [], False
    for part in re.split(r'(<[^>]+>)', body):
        if part.startswith('<'):
            pre = part.startswith('<pre') or (pre and part!='</pre>')
        elif not pre:
            part = re.sub(r'(?<=[가-힣][.?]) +(?=\S)', '<br>', part)
            part = re.sub(r'(?<=[가-힣][.?]) +$', '<br>', part)
            if part.startswith(' ') and len(out)>1 and re.match('</(b|strong|a)>', out[-1]) and re.search(r'[가-힣][.?]$', out[-2]):
                part = '<br>'+part.lstrip()
        out.append(part)
    return ''.join(out)
def label_cells(m):
    """칸이 셋 이상인 표는 휴대폰에서 한 줄씩 카드로 풀어 보여 준다. 칸 이름을 data-label로 넣어 둔다."""
    heads = [re.sub('<[^>]+>', '', h) for h in re.findall(r'<th[^>]*>(.*?)</th>', m[0], re.S)]
    if len(heads)<3:
        return m[0]
    count = iter(range(10**6))
    return re.sub(r'<td', lambda _: f'<td data-label="{escape(heads[next(count)%len(heads)])}"', m[0]).replace('<table>', '<table class="wide">')
for key,(title,desc) in EASY.items():
    body = (WWW/'pages'/f'{key}.html').read_text()
    body = re.sub(r'\{\{role:(\w+)\}\}', avatar, body)
    body = re.sub(r'\{\{shot:([^}]+)\}\}', shot, body)
    body = re.sub(r'\{\{list:(\w+)\}\}', doclist, body).replace('{{v}}', VERSION).replace('{{setup}}', SETUP)
    assert '{{' not in body, key
    body = one_line_each(body)
    page(key, title, desc, body if key=='index' else f'<div class="page">{body}</div>',
         'cloudflare' if key=='installation' else key, f'{key}-full.html' if key in FULL else '')
assert {f.stem for f in (ROOT/'docs').glob('*.md')} == set(DOCS)
for key,(title,desc) in DOCS.items():
    src = (ROOT/'docs'/f'{key}.md').read_text()
    for host in re.findall(r'https?://([^/\s)`"\'<>]+)', src):
        assert not re.search(r'chatgpt(?:-team)?\.site$', host), (key, host)
        assert not host.endswith('workers.dev') or host in EXAMPLE_HOSTS, (key, host)
    html = subprocess.run(['pandoc','-f','gfm-raw_html','-t','html5','--no-highlight','--wrap=none'],
                          text=True,input=src,check=True,capture_output=True).stdout
    html = re.sub(r'href="([\w-]+)\.md(#[^"]*)?"', lambda m: f'href="{m[1]}{"-full" if m[1] in FULL else ""}.html{m[2] or ""}"', html)
    html = html.replace('href="reference/', f'href="{REPO}/blob/main/docs/reference/')
    html = html.replace('href="../README.md"', 'href="index.html"').replace('href="../downloads/', 'download href="downloads/')
    html = html.replace('<table>', '<div class="scroll" role="region" aria-label="가로로 볼 수 있는 표" tabindex="0"><table>').replace('</table>', '</table></div>')
    html = re.sub(r'<colgroup>.*?</colgroup>', '', html, flags=re.S)
    if key=='architecture':
        html = re.sub('<pre[^>]*>', '<pre class="diagram">',html,count=1)
    toc = ''.join(f'<a data-section="{i}" href="#{i}">{name}</a>' for i,name in re.findall(r'<h2 id="([^"]+)">(.+?)</h2>', html))
    assert toc and html.startswith('<h1'), key
    # 본문은 큰 제목(h2)별로 접는다. 주소의 #위치나 목차를 누르면 해당 칸이 자동으로 펼쳐진다(guide.js). 인쇄할 때는 모두 펼친다.
    h1, rest = re.match(r'(<h1[^>]*>.*?</h1>)(.*)', html, re.S).groups()
    pre, *secs = re.split(r'(?=<h2 id=")', rest)
    if key in FULL:
        # 쓰는 사람용 문서는 짧으므로 접지 않고, 쉬운 쪽처럼 한 문장을 한 줄에 둔다.
        html = h1 + f'<p class="back">꼭 알아 둘 것만 모았습니다. 처음이라면 <a href="{key}.html">쉬운 설명</a>부터 보세요.</p>' + rest
        html = re.sub(r'<table>.*?</table>', label_cells, one_line_each(html), flags=re.S)
        page(key+'-full', title+' 자세히', desc, f'<div class="reader short"><aside><b>이 문서에서</b>{toc}</aside><article>{html}</article></div>', 'more')
        continue
    else:
        glance = (WWW/'summary'/f'{key}.html').read_text()
        html = h1 + f'<section class="glance" aria-label="한눈에 보기"><h2>한눈에 보기</h2>{glance}</section>'
    html += '<div class="expand"><button type="button" data-expand>모두 펼치기</button></div>'
    if pre.strip():
        html += f'<details class="sec"><summary><span class="pre">시작 전에</span></summary><div class="body">{pre}</div></details>'
    for sec in secs:
        head, body = re.match(r'(<h2 id="[^"]+">.*?</h2>)(.*)', sec, re.S).groups()
        html += f'<details class="sec"><summary>{head}</summary><div class="body">{body}</div></details>'
    page(key, title, desc, f'<div class="reader"><aside><b>이 문서에서</b>{toc}</aside><article>{html}</article></div>', 'more')

class LinkCheck(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids=set()
        self.links=[]
    def handle_starttag(self, tag, attrs):
        obj = dict(attrs)
        if 'id' in obj:
            assert obj['id'] not in self.ids
            self.ids.add(obj['id'])
        for k in ('src','href'):
            if k in obj:
                self.links.append(obj[k])
        if 'srcset' in obj:
            self.links.append(obj['srcset'])

pages = {}
for k,v in files.items():
    if k.endswith('.html'):
        assert b'chatgpt.site' not in v and b'chatgpt-team.site' not in v
        pages[k] = LinkCheck()
        pages[k].feed(v.decode())
for k,doc in pages.items():
    for link in doc.links:
        if link==REPO or re.match(r'https?://', link):
            continue
        path,_,anchor=unquote(link).partition('#')
        assert (path or k) in files, (k,link)
        assert not anchor or anchor in pages[path or k].ids, (k,link)
for name,data in files.items():
    dest=OUT/name
    dest.parent.mkdir(parents=True,exist_ok=True)
    dest.write_bytes(data)
assert {p.relative_to(OUT).as_posix() for p in OUT.rglob('*') if p.is_file()}==set(files)
print(len(pages),'pages,',sum(len(i.links) for i in pages.values()),'links and assets checked, installer and role ZIPs verified.')
