// 여섯 비서의 지침과 화면 글에 적힌 대로 했을 때 서버가 그대로 되는지 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NIGHT, cuts3, level, owner, pass, stage } from './content-guard-fixture.mjs';

const read = (x) => readFileSync(x, 'utf8');
const roles = ['duet', 'muse', 'dots', 'gemini', 'grok'];

test('지침 · 사진을 만들 수 없을 때 적힌 대로 보내면, 내 차례가 아니어도 검수 차례여도 다른 비서가 이어받는다', async (t) => {
  for (const r of roles) {
    const said = /`ieum_files (\{"op":"submit","deliverable_id"[^`]+\})`/.exec(read(`skills/ieum-${r}/SKILL.md`));
    assert.ok(said, r + ' 지침에 보내는 방법이 없다');
    assert.deepEqual(Object.keys(JSON.parse(said[1])), ['op', 'deliverable_id', 'fallback_text', 'reason']);
    assert.doesNotMatch(read(`skills/ieum-${r}/SKILL.md`), /action=issue로[^\n]*사진을 만드는 기능이 없습니다/);
  }
  // 새 기준은 검수가 끝난 뒤에 부탁하고, 전에 시작한 글(old)은 기획 뒤에 바로 부탁한다.
  for (const [old, late] of [[true, false], [true, true], [false, true]]) {
    const s = await stage(t, { start: NIGHT, channels: ['instagram'], old }), { f } = s, id = await s.make(24 * 60);
    await s.submit('duet', id, cuts3);
    if (late) await s.write('muse', id); // 이제 닷츠는 검수 차례다
    if (!old) await s.submit('dots', id, pass);
    const said = JSON.parse(/`ieum_files (\{"op":"submit","deliverable_id"[^`]+\})`/.exec(read('skills/ieum-dots/SKILL.md'))[1]);
    await s.as('dots', 'ieum_files', { ...said, deliverable_id: s.cells(id)[0].id });
    assert.deepEqual([!!f.flow(id).blocked, s.cells(id).some((d) => d.role === 'dots')], [false, false]);
  }
});

test('지침 · 배정 요청과 붙여 넣는 안내문도 ‘기획 담당은 웹에서 찾아도 된다’와 어긋나지 않는다', async (t) => {
  const s = await stage(t);
  await s.start();
  const { plans } = await s.as('pickle', 'ieum_checkin', {});
  const said = JSON.stringify(plans ?? {}), bad = [];
  if (/다른 담당과 피클은 검색하지 않고/.test(said) && !/기획/.test(/[^"]*다른 담당과 피클은 검색하지 않고[^"]*/.exec(said)[0])) bad.push('피클이 받는 배정 안내');
  const prompts = JSON.parse(read('ui/prompts.json'));
  for (const r of roles) for (const [k, v] of Object.entries(prompts[r])) if (k !== 'trial' && typeof v === 'string' && /외부 검색/.test(v) && !/외부 검색은 [^.]*콘텐츠의 기획이나 검수를 맡았을 때만/.test(v)) bad.push(r + ' ' + k);
  assert.match(prompts.duet.workMcp, /외부 발송·게시·결제는 하지 마세요\. 외부 검색은/);
  assert.deepEqual(bad, []);
});

test('지침 · 앞 버전의 글은 ‘미확인’이 남아도 피클이 보고 확인하면 올라간다. 도움말·화면은 새 흐름을 말한다', async (t) => {
  for (const file of ['ui/help.js', 'ui/content.js', 'skills/ieum-pickle/SKILL.md']) {
    assert.doesNotMatch(read(file), /검수를 통과한 글[만은] (정한 시각에 )?올라갑니다/, file);
    assert.match(read(file), file.startsWith('ui') ? /멈춘 글만/ : /앞 버전에서 시작한 글은 검수를 통과했거나 피클이 보고 확인해야 올라갑니다/, file);
  }
  const s = await stage(t, { start: NIGHT }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, '기획');
  await s.write('muse', id);
  await s.submit('dots', id, '합격\n가격 4,500원 | 미확인 | 원문에 없음\n올릴 글만 있음 | 일치 | -' + level);
  await s.as('pickle', 'ieum_post', { op: 'get', id });
  await s.submit('pickle', id, '확인했습니다.');
  await f.cron();
  assert.equal(s.row().status, 'scheduled', s.row().note);
});

test('지침 · 지침의 표가 칸 수대로 읽힌다(보기에 든 | 때문에 칸이 밀리지 않는다)', () => {
  const bad = [];
  for (const r of roles) {
    const lines = read(`skills/ieum-${r}/SKILL.md`).split('\n'), i = lines.findIndex((x) => x.startsWith('| 맡은 일 |'));
    for (const x of lines.slice(i, i + 7)) if (x.replace(/\\\|/g, '').split('|').length !== 5) bad.push(r + ': ' + x.slice(0, 20));
  }
  assert.deepEqual(bad, []);
});

test('지침 · 지침이 바뀌면 듀엣과 닷츠를 한 번씩만 부른다', async (t) => {
  const s = await stage(t), { f } = s;
  await f.dots();
  await f.duet();
  await f.cron();
  for (const [role, via] of [['duet', 'mcp'], ['duet', 'oauth'], ['dots', 'account']]) f.sql.prepare("INSERT OR REPLACE INTO ieum_guidance(owner,role,via,revision,sent_at) VALUES(?,?,?,'b86729a3b5dd',1)").run(owner, role, via);
  for (let i = 0; i < 12; i++) { f.go(5); await f.cron(); await f.api('/api/state'); }
  const calls = f.sql.prepare("SELECT role,count(*) AS n FROM ieum_attention WHERE scope='guidance' GROUP BY role ORDER BY role").all().map((x) => [x.role, x.n]);
  assert.deepEqual(calls, [['dots', 1], ['duet', 1]]);
});
