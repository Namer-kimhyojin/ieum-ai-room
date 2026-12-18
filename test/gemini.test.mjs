// 제미나이 비서: 배정·제출·토론 5명 참여가 다른 비서와 같은 규칙으로 동작한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './project-fixture.mjs';

test('제미나이 · 업무를 받아 결과를 내고, 다섯 명 토론에 참여한다', async (t) => {
  const f = fixture(t);
  const gemini = await f.browser('gemini');
  const job = await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '사례 조사', source: '지역 축제 사례', roles: ['duet', 'gemini'] });
  const seen = (await f.api('/role-api/state', undefined, gemini)).jobs.find((j) => j.id === job.id);
  assert.ok(seen, '제미나이는 배정된 업무를 본다');
  await f.api('/role-api/result', { id: job.id, text: '사례 3건 · 출처 포함' }, gemini);
  assert.equal(f.sql.prepare('SELECT gemini FROM ieum_job WHERE id=?').get(job.id).gemini, '사례 3건 · 출처 포함');
  // 담당은 최대 네 명(듀엣·뮤즈·닷츠·제미나이).
  const all4 = await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '전체 검토', source: '원문', roles: ['duet', 'muse', 'dots', 'gemini'] });
  assert.ok(all4.id);
  let d = await f.api('/api/debate', { action: 'create', consent: true, request_id: crypto.randomUUID(), title: '주제', goal: '목표',
    participants: ['pickle', 'duet', 'muse', 'dots', 'gemini'], mode: 'free', rounds: 1 });
  d = d.room || d;
  assert.deepEqual(d.participants, ['pickle', 'duet', 'muse', 'dots', 'gemini']);
  // 끄면 진행 중 업무와 토론에서 빠진다.
  const out = await f.api('/api/roleswitch', { action: 'set', role: 'gemini', enabled: false });
  assert.deepEqual(out.dropped, { jobs: 1, debates: 1 });
  assert.match(await f.denied('/role-api/state', undefined, gemini, 403), /제미나이는 사용자가 꺼 두었습니다/);
});
