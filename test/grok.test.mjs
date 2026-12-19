// 그록 비서: 배정·제출·토론 참여·끄기가 다른 비서와 같은 규칙으로 동작한다. PC 연결 도구(짝 맞추기)에는 나오지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './project-fixture.mjs';

test('그록 · 업무를 받아 결과를 내고, 여섯 명 토론에 참여하고, 끄면 빠진다', async (t) => {
  const f = fixture(t);
  const grok = await f.browser('grok');
  const job = await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '반응 조사', source: '축제 발표 반응', roles: ['duet', 'grok'] });
  const seen = (await f.api('/role-api/state', undefined, grok)).jobs.find((j) => j.id === job.id);
  assert.ok(seen, '그록은 배정된 업무를 본다');
  await f.api('/role-api/result', { id: job.id, text: 'X 반응 20건 · 긍정 12 · 출처 포함' }, grok);
  assert.equal(f.sql.prepare('SELECT grok FROM ieum_job WHERE id=?').get(job.id).grok, 'X 반응 20건 · 긍정 12 · 출처 포함');
  // 담당은 최대 다섯 명(듀엣·뮤즈·닷츠·제미나이·그록).
  const all5 = await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '전체 검토', source: '원문', roles: ['duet', 'muse', 'dots', 'gemini', 'grok'] });
  assert.ok(all5.id);
  let d = await f.api('/api/debate', { action: 'create', consent: true, request_id: crypto.randomUUID(), title: '주제', goal: '목표',
    participants: ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'], mode: 'free', rounds: 1 });
  d = d.room || d;
  assert.deepEqual(d.participants, ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok']);
  const out = await f.api('/api/roleswitch', { action: 'set', role: 'grok', enabled: false });
  assert.deepEqual(out.dropped, { jobs: 1, debates: 1 });
  assert.match(await f.denied('/role-api/state', undefined, grok, 403), /그록은 사용자가 꺼 두었습니다/);
});
