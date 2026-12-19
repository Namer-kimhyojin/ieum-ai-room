"""Build a GitHub Pages site from the repository manuals. No remote content or credentials."""
from pathlib import Path
from html import escape
from html.parser import HTMLParser
from urllib.parse import unquote
import re
import subprocess
import zipfile
import hashlib
import io

ROOT = Path(__file__).resolve().parents[1]
WWW = ROOT / 'website'
OUT = ROOT / 'dist/pages'
DOCS = {
    'cloudflare': ('Cloudflare 설치', '내 Cloudflare 무료 계정에 협업실을 설치하세요. 추천 방식입니다.'),
    'installation': ('ChatGPT Sites 설치', '내 ChatGPT 계정에 협업실과 파일 저장소를 설치하세요.'),
    'connections': ('AI별 연결', '앱별로 연결을 승인하고 설정 문구를 복사하세요.'),
    'user-guide': ('첫 업무 실습', '강연 안내문의 오류를 찾고 최종 보고까지 따라가 보세요.'),
    'troubleshooting': ('문제 해결', '로그인, 권한 승인, 업무 지연과 예약을 점검하세요.'),
    'architecture': ('아키텍처', '자료별 권한과 버전 관리, 담당자 사이의 업무 흐름을 살펴보세요.'),
    'development': ('개발과 운영', '빌드, 테스트, 패키지 생성과 배포 절차를 확인하세요.'),
    'design-cloudflare-unified': ('설계안', 'Cloudflare 통합 구조와 보안 설계 초안을 살펴보세요.'),
}
# 문서에 쓸 수 있는 Workers 주소는 예시뿐이다. 실제 개인 주소가 들어가면 생성을 멈춘다.
EXAMPLE_HOSTS = {'ieum.내계정.workers.dev', 'ieum.example.workers.dev'}
REPO = 'https://github.com/Namer-kimhyojin/ieum-ai-room'
files = {n:(WWW/n).read_bytes() for n in ('flow.svg','icon.svg','guide.css','guide.js')}
files['.nojekyll'] = b''
files['downloads/ieum-install.zip'] = (ROOT/'downloads/ieum-install.zip').read_bytes()
files['downloads/ieum-install-cf.zip'] = (ROOT/'downloads/ieum-install-cf.zip').read_bytes()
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
        assert archive.namelist() == [entry], path
        body = archive.read(entry)
        assert body == (ROOT / 'skills' / entry).read_bytes(), path
        assert not re.search(rb'https?://|appgprj_', body, re.I), path

def page(key, title, desc, body):
    links = ''.join('<a href="'+k+'.html"'+(' aria-current="page"' if k==key else '')+'>'+v[0]+'</a>' for k,v in DOCS.items())
    files[key+'.html'] = f'''<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<title>{escape(title)} · 이음 AI 협업실</title><meta name="description" content="{escape(desc)}">
<link rel="icon" href="icon.svg"><link rel="stylesheet" href="guide.css"><script defer src="guide.js"></script></head>
<body id="top"><a class="skip" href="#content">본문 바로가기</a>
<header><div class="wrap bar"><a class="brand" href="index.html"><img src="icon.svg" width="32" height="32" alt="">이음 <span>AI 협업실</span></a>
<button class="menu" aria-controls="nav" aria-expanded="false">메뉴</button><nav id="nav" aria-label="설명서">{links}</nav>
<a class="repo" href="{REPO}" aria-label="GitHub 저장소">GitHub</a></div></header>
<main class="wrap" id="content">{body}</main>
<footer><div class="wrap"><b>이음 · AI 협업실</b><span>GitHub Pages에서 제공하는 공개 설명서입니다.</span><a href="#top">맨 위로</a></div></footer>
</body></html>
'''.encode()

cards = ''.join(f'<a href="{k}.html"><h3>{title}</h3><p>{desc}</p></a>' for k,(title,desc) in DOCS.items())
page('index','사용 설명서','개인 협업실 설치부터 AI 연결, 공동 자료실의 파일 공유와 Google Drive 연동까지 안내합니다.',(WWW/'home.html').read_text().replace('{{cards}}',cards))
assert {f.stem for f in (ROOT/'docs').glob('*.md')} == set(DOCS)
for key,(title,desc) in DOCS.items():
    src = (ROOT/'docs'/f'{key}.md').read_text()
    for host in re.findall(r'https?://([^/\s)`"\'<>]+)', src):
        assert not re.search(r'chatgpt(?:-team)?\.site$', host), (key, host)
        assert not host.endswith('workers.dev') or host in EXAMPLE_HOSTS, (key, host)
    html = subprocess.run(['pandoc','-f','gfm-raw_html','-t','html5','--no-highlight','--wrap=none'],
                          text=True,input=src,check=True,capture_output=True).stdout
    html = re.sub(r'href="([\w-]+)\.md(#[^"]*)?"', r'href="\1.html\2"', html)
    html = html.replace('href="../README.md"', 'href="index.html"').replace('href="../downloads/', 'download href="downloads/')
    html = html.replace('<table>', '<div class="scroll" role="region" aria-label="가로로 볼 수 있는 표" tabindex="0"><table>').replace('</table>', '</table></div>')
    html = re.sub(r'<colgroup>.*?</colgroup>', '', html, flags=re.S)
    if key=='architecture':
        html = re.sub('<pre[^>]*>', '<pre class="diagram">',html,count=1)
    toc = ''.join(f'<a data-section="{i}" href="#{i}">{name}</a>' for i,name in re.findall(r'<h2 id="([^"]+)">(.+?)</h2>', html))
    assert toc and html.startswith('<h1'), key
    page(key,title,desc,f'<div class="reader"><aside><b>이 문서에서</b>{toc}</aside><article>{html}</article></div>')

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
