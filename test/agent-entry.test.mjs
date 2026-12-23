// 깃허브 주소만 받은 AI가 저장소 첫 화면에서 설치·업데이트 안내까지 끊기지 않고 가는지 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';

const read = (path) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const REPO = 'https://github.com/Namer-kimhyojin/ieum-ai-room';
const links = (path) => [...read(path).matchAll(/\]\((?!https?:|mailto:|#)([^)#\s]+)(?:#[^)]*)?\)/g)]
  .map(([, to]) => posix.normalize(posix.join(posix.dirname(path), to)));

test('the repository front page tells an AI where the installation steps are', () => {
  const readme = read('README.md');
  const section = readme.slice(readme.indexOf('## 설치하기'), readme.indexOf('## 어떤 설명이 필요한가요'));
  // 사람이 그대로 복사할 한 문장: 저장소 주소와 부탁
  assert.ok(section.includes('```text\n' + REPO + ' 이음 설치해 줘.\n```'), section);
  // 첫 화면만 읽은 AI도 바로 갈 수 있게 두 파일을 모두 잇는다
  for (const to of ['AGENTS.md', 'skills/ieum-install/SKILL.md']) assert.ok(section.includes('](' + to + ')'), to);
  // 채팅만 되는 AI에 보내면 안 된다는 것을 사람도 안다
  assert.match(section, /채팅만/);
});

test('AGENTS.md only points: which request goes to which guide', () => {
  const guide = read('AGENTS.md');
  for (const to of ['skills/ieum-install/SKILL.md', 'skills/ieum-install/references/update.md', 'docs/development.md'])
    assert.ok(guide.includes('](' + to + ')'), to);
  // 절차를 베끼면 두 벌이 되어 어긋난다
  assert.doesNotMatch(guide, /```|wrangler|git clone|winget|npm |install-cloudflare\.mjs/);
  assert.doesNotMatch(guide, /\d+\.\d+\.\d+/, '버전 번호를 적으면 다음 버전에서 틀린다');
  assert.ok(guide.length < 3000, '짧아야 끝까지 읽는다: ' + guide.length);
  // 설치할 수 없는 곳에서는 설치한 척하지 않는다
  assert.match(guide, /명령을 실행할 수 없/);
  assert.ok(guide.includes('https://namer-kimhyojin.github.io/ieum-ai-room/downloads/ieum-install.cmd'));
  // 본인이 할 일과 비밀값
  for (const word of ['가입', '로그인', '지문', '승인', '비밀번호', '설정 코드']) assert.ok(guide.includes(word), word);
  // Claude Code는 CLAUDE.md를 읽는다. 같은 내용을 두 번 적지 않고 불러온다.
  assert.match(read('CLAUDE.md'), /^@AGENTS\.md$/m);
});

test('every guide an AI can reach from the front page exists in the repository', () => {
  const seen = new Set(), queue = ['AGENTS.md'];
  while (queue.length) {
    const path = queue.shift();
    if (seen.has(path)) continue;
    seen.add(path);
    assert.ok(existsSync(path), '없는 파일: ' + path);
    // 설치·업데이트 안내와 거기서 이어지는 글만 따라간다
    if (/^(?:AGENTS\.md|skills\/[\w./-]+\.md)$/.test(path))
      for (const to of links(path)) {
        assert.ok(existsSync(to), path + ' → ' + to);
        queue.push(to);
      }
  }
  for (const path of ['cloudflare', 'sites', 'native', 'update', 'connect'].map((n) => 'skills/ieum-install/references/' + n + '.md'))
    assert.ok(seen.has(path), path);
  assert.ok(seen.has('skills/ieum/references/connect.md'), '연결 안내 원본');
});

test('the skill works when it is read from the repository and by any AI that can run commands', () => {
  const skill = read('skills/ieum-install/SKILL.md');
  assert.match(skill, /저장소에서 바로 읽/);
  // Claude Code가 아니어도 내 컴퓨터에서 명령을 실행하면 묻지 않고 Cloudflare로 간다
  assert.match(skill, /\| 말하지 않았고 내 컴퓨터에서 명령을 실행할 수 있음[^|]*\| 내 Cloudflare \|/);
  // 실행할 수 없으면 멈추고 설치 파일을 알려 준다
  assert.ok(skill.includes('downloads/ieum-install.cmd'));
});
