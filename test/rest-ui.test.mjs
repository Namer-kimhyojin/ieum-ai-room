import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync('ui/automation.js', 'utf8') + '\n;automationCenter';
const moment = 50_000;
async function board(role = 'owner', prompts) {
  const calls = [],
    nodes = new Map(),
    handlers = {};
  const rest = ['pickle', 'muse'].map((role, i) => ({
    role,
    url: 'https://example.test/api/v1/' + role + '/poll',
    prompt: role + ' <조회용 지침>',
    polls: i ? 2 : 0,
    revision: i ? 'v1' : null,
    issued_at: i ? 1000 : null,
    last_test: i ? moment - 1 : null,
    last_poll: i ? moment - 361 : null,
    previous_poll: i ? moment - 662 : null,
    last_ready: i ? 1 : null,
    app: i ? { revision: 'v1', issued_at: 1000 } : null,
    stale: [],
  }));
  const modal = {
    open: false,
    close() {
      this.open = false;
      this.html = '';
    },
    querySelector: () => (modal.html?.includes('data-rest-key') ? node('#bridge-key') : null),
  };
  function node(id) {
    if (id.includes(':focus')) return null;
    if (id === '#ac-rest-confirm' && !modal.html?.includes('ac-rest-confirm')) return null;
    if (!nodes.has(id))
      nodes.set(id, {
        hidden: true,
        setAttribute() {},
        focus() {
          this.focused = true;
        },
        scrollIntoView() {
          this.scrolled = true;
        },
      });
    return nodes.get(id);
  }
  const f = { calls, rest, modal, node, handlers };
  const ctx = {
    URL, location: new URL('https://example.test/room'),
    role,
    DEMO: false,
    state: { compose_workspace: 'A' },
    mode: 'automation',
    labels: ['pickle', 'muse', 'dots', 'duet'],
    names: { owner: '관리자', pickle: '피클', muse: '뮤즈', duet: '듀엣', dots: '닷츠' },
    isOwner: () => role === 'owner',
    window: {
      addEventListener(k, fn) {
        handlers[k] = fn;
      },
    },
    document: { addEventListener() {} },
    monitorIntervals: new Map(),
    monitorEdits: new Map(),
    avatar: () => '',
    icon: () => '',
    time: String,
    $: node,
    modal,
    action: (title, op, icon, cls, extra = '') => '<button class="' + cls + '" ' + extra + '>' + title + '</button>',
    h: (s) => String(s).replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    toast() {}, wipeNote: '60초 뒤 지워질 수 있으니 바로 붙여 넣으세요',
    clearTimeout() {},
    setTimeout() {},
    dialog(title, html) {
      modal.open = true;
      modal.html = title + html;
    },
    async api(path, body) {
      calls.push({ path, ...body });
      if (path === 'autonomy')
        return {
          policy: { enabled: true },
          claude: { ready: true },
          dots: { active: 0 },
          cycles: [],
          items: [],
        };
      if (path === 'automation') return { now: moment, rest, agents: [], items: [] };
      if (f.lost) throw f.lost === true ? Error('private error detail') : f.lost;
      if (f.wait)
        await new Promise((r) => {
          f.release = r;
        });
      const row = rest.find((r) => r.role === body.role);
      if (body.action === 'revoke') {
        row.revision = row.app = null;
        return { ok: true };
      }
      row.revision = 'v2';
      row.app = { revision: 'v2', issued_at: moment };
      return { ok: true, token: 'private mock key' };
    },
  };
  if (prompts) ctx.PROMPTS = prompts;
  const ac = runInNewContext((prompts ? readFileSync('ui/autonomy.js', 'utf8') + '\n;' : '') + source, ctx);
  await ac.enter();
  f.html = () => node('#automation').outerHTML;
  f.click = (value, role) => ac.click({ dataset: { value, role }, setAttribute() {} });
  f.writes = () => calls.filter((c) => c.path !== 'automation');
  f.reset = ac.reset;
  return f;
}

test('REST 설정은 두 역할만 표시하고 정기 조회의 시각과 지연을 시험 및 통합 조회와 구분한다', async () => {
  const f = await board();
  assert.match(f.html(), /<h2>할 일 확인<\/h2>/);
  assert.match(f.html(), /피클 · 키 미발급/);
  assert.match(f.html(), /뮤즈 · 조회 지연/);
  assert.match(f.html(), /5분 1초/);
  for (const r of f.rest) {
    assert.ok(f.html().includes(r.url) && f.html().includes(r.url.replace('/poll', '/check')));
    assert.ok(f.html().includes(r.role + ' &lt;조회용 지침&gt;'));
  }
  assert.doesNotMatch(f.html(), /ac-rest-duet|ac-rest-dots|<조회용 지침>/);
  await f.click('rest-toggle');
  assert.equal(f.node('#ac-rest-body').hidden, false);
  f.rest[1].last_poll = moment - 360;
  await f.click('refresh');
  assert.match(f.html(), /설정 닫기/);
  assert.match(f.html(), /뮤즈 · 조회 기록 있음/);
  assert.deepEqual(f.writes(), []);
});
test('REST 키 발급은 역할·확인·버전을 검사하고 마스킹된 일회성 필드에만 표시한다', async () => {
  const f = await board();
  await f.click('rest-issue', 'duet');
  assert.equal(f.modal.open, false);
  await f.click('rest-issue', 'pickle');
  assert.match(f.modal.html, /id="ac-rest-confirm"[^>]*>[\s\S]*?새 키 만들기</);
  await f.click('rest-confirm', 'muse');
  assert.deepEqual(f.writes(), []);
  await f.click('rest-confirm', 'pickle');
  await f.click('rest-confirm', 'pickle');
  assert.deepEqual(f.writes(), [{ path: 'rest', action: 'issue', role: 'pickle', revision: null }]);
  assert.match(f.modal.html, /type="password"/);
  assert.equal(f.node('#bridge-key').value, 'private mock key');
  assert.doesNotMatch(f.html() + f.modal.html, /private mock key/);
  f.handlers.pagehide();
  assert.equal(f.node('#bridge-key').value, '');
  assert.equal(f.modal.open, false);
  await f.click('rest-issue', 'muse');
  assert.match(f.modal.html, /id="ac-rest-confirm"[^>]*>[\s\S]*?새 키 만들기</);
  await f.click('rest-confirm', 'muse');
  f.modal.close();
  await f.click('rest-revoke', 'muse');
  assert.match(f.modal.html, /class="sec-danger"[^>]*>[^<]*해제 확인/, '끊는 단추는 빨강');
  await f.click('rest-confirm', 'muse');
  assert.deepEqual(f.writes().slice(1), [
    { path: 'rest', action: 'issue', role: 'muse', revision: 'v1' },
    { path: 'rest', action: 'revoke', role: 'muse', revision: 'v2' },
  ]);
});
test('PC 연결 도구의 키만 있으면 앱 키는 새로 발급하고 PC 키는 건드리지 않는다', async () => {
  const f = await board();
  // 뮤즈: PC가 쓰는 키(pc1)만 있고 앱에 넣은 키는 없다
  Object.assign(f.rest[1], { revision: 'pc1', app: null });
  await f.click('refresh');
  const card = f.html().slice(f.html().indexOf('id="ac-rest-card-muse"')).split('</article>')[0];
  assert.match(card, /새 키 만들기/);
  assert.doesNotMatch(card, /키 해제/);
  await f.click('rest-revoke', 'muse');
  assert.equal(f.modal.open, false);
  await f.click('rest-issue', 'muse');
  assert.match(f.modal.html, /PC 연결 도구가 쓰는 키는 그대로입니다/);
  await f.click('rest-confirm', 'muse');
  assert.deepEqual(f.writes(), [{ path: 'rest', action: 'issue', role: 'muse', revision: null }]);
});
test('REST 설정은 비서에게 노출되지 않으며 오류나 계정 변경 후 키를 표시하거나 재요청하지 않는다', async () => {
  const a = await board('pickle');
  assert.doesNotMatch(a.html(), /REST/);
  await a.click('rest-issue', 'pickle');
  assert.deepEqual(a.calls, []);
  const f = await board();
  f.lost = true;
  await f.click('rest-issue', 'pickle');
  await f.click('rest-confirm', 'pickle');
  assert.match(f.html(), /변경을 확인하지 못했습니다/);
  assert.doesNotMatch(f.html(), /private/);
  // 서버가 말한 까닭은 그대로 보여 준다
  await f.click('refresh');
  f.lost = Object.assign(Error('조회 키가 이미 변경되었습니다. 새로고침한 뒤 상태를 확인하세요.'), { status: 409 });
  await f.click('rest-issue', 'pickle');
  await f.click('rest-confirm', 'pickle');
  assert.match(f.html(), /조회 키가 이미 변경되었습니다/);
  f.lost = Object.assign(Error('본인 확인을 취소했습니다. 다시 누르면 확인 창이 열립니다.'), { cancelled: true });
  await f.click('refresh');
  await f.click('rest-issue', 'pickle');
  await f.click('rest-confirm', 'pickle');
  assert.match(f.html(), /본인 확인을 취소했습니다\. 키는 바뀌지 않았습니다/);
  await f.click('refresh');
  assert.equal(f.writes().length, 3, '저절로 다시 보내지 않는다');
  f.lost = false;
  f.wait = true;
  await f.click('rest-issue', 'muse');
  const reply = f.click('rest-confirm', 'muse');
  f.reset();
  f.release();
  await reply;
  assert.equal(f.modal.open, false);
  assert.ok(!f.node('#bridge-key').value);
});

test('비서별 권장 방식은 네 문구와 해당 설정으로 연결하며 기존 예약이나 연결을 바꾸지 않는다', async () => {
  const prompts = Object.fromEntries(
    ['pickle', 'duet', 'muse', 'dots'].map((k) => [
      k,
      {
        method: '방법-' + k,
        support: '지원-' + k,
        recommended: '<권장-' + k + '>',
      },
    ]),
  );
  const f = await board('owner', prompts);
  const html = f.html();
  assert.match(html, /비서별 권장 방식/);
  assert.match(html, /비서 지침 → 처음 설정 글까지 복사/);
  assert.match(html, /설정만 따로 요청할 때/);
  assert.match(html, /정기 통합 조회 지연/);
  assert.match(html, /비서별 정기 점검 · 선택 사항/);
  for (const key of Object.keys(prompts)) {
    assert.ok(html.includes('방법-' + key) && html.includes('지원-' + key));
    assert.ok(html.includes('&lt;권장-' + key + '&gt;'));
    assert.ok(html.includes('data-target="ac-recommended-' + key + '"'));
    assert.equal(html.split('id="ac-recommended-' + key + '"').length, 2);
  }
  assert.ok(html.includes('href="/room#live"'));
  for (const key of ['pickle', 'muse']) {
    await f.click('method', key);
    assert.match(f.html(), /설정 닫기/);
    assert.ok(f.node('#ac-rest-card-' + key).scrolled);
    assert.equal(f.html().split('id="ac-rest-card-' + key + '"').length, 2);
  }
  await f.click('method', 'duet');
  assert.match(f.modal.html, /Fire URL/);
  assert.match(f.node('#au-panel').outerHTML, /듀엣 호출 연결/);
  assert.ok(f.calls.every((c) => c.action === 'overview'));
  assert.doesNotMatch((await board('muse', prompts)).html(), /비서별 권장 방식/);
  assert.doesNotMatch((await board()).html(), /비서별 권장 방식|undefined/);
});
test('기존 인증과 전용 키는 같은 방식의 두 정기 조회만 비교하며 시험이 지연을 지우지 않는다', async () => {
  const f = await board();
  const [pickle, muse] = f.rest;
  pickle.native = { last_test: moment - 1, polls: 0 };
  muse.native = { last_test: moment - 2, polls: 0 };
  await f.click('refresh');
  assert.match(f.html(), /피클 · 시험 확인 · 첫 조회 대기 · 기존 인증/);
  assert.match(f.html(), /뮤즈 · 조회 지연 · 조회 키/);
  Object.assign(pickle.native, {
    last_poll: moment - 2,
    previous_poll: moment - 302,
    last_ready: 2,
    polls: 4,
  });
  Object.assign(muse.native, { last_poll: moment - 10, polls: 1 });
  await f.click('refresh');
  assert.match(f.html(), /피클 · 조회 기록 있음 · 기존 인증/);
  assert.match(f.html(), /뮤즈 · 조회 기록 있음 · 기존 인증/);
  assert.match(f.html(), /<dd>5분<\/dd>/);
  assert.match(f.html(), /두 번 조회 후 표시/);
  assert.doesNotMatch(f.html(), /5분 1초|키 미발급/);
  Object.assign(muse, { last_poll: moment - 1, previous_poll: moment - 361 });
  await f.click('refresh');
  assert.match(f.html(), /뮤즈 · 조회 기록 있음 · 조회 키/);
  assert.match(f.html(), /<dd>6분<\/dd>/);
  assert.deepEqual(f.writes(), []);
});
