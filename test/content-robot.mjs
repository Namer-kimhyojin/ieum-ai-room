// 시험에서 쓰는 비서 흉내(content-answers.test.mjs): 정한 간격마다 와서 이음이 준 것(ieum_checkin·brief.task)만 보고 일한다.
import { NIGHT, jpeg, stage } from './content-guard-fixture.mjs';
const DAY = (now) => new Date((now + 32400) * 1000).toISOString().slice(0, 10);
const text = '새 비서가 나왔습니다. 12월 10일에 나온 가는 9곳과 이어집니다. 저는 가가 맞다고 봅니다. 오늘 하나만 맡겨 보세요.\n출처: 발표한 곳, 1월 13일';
const facts = '가: 12월 10일 출시 @ 왼쪽 / 가: 9곳 연결 @ 오른쪽 / 결제는 내가 승인 / 오늘 하나 맡기기';
const shots = [1, 2, 3].map((n) => `사진 | ${n} | 비서 고르기 ${['하나', '둘', '셋'][n - 1]} / ${facts} | 종이 마을 ${n}`).join('\n');
const plan = (now) => '기획\n소식 | ' + DAY(now - 86400) + ' | https://example.com/news/1 | 예약까지 해 줌\n화풍 | 종이 공예. 크림색\n사실: 9곳';
const check = '합격\n12월 10일 출시 | 일치 | 발표문 첫 줄\n9곳 | 일치 | 발표문 둘째 줄\n새 소식 | 일치 | 1월 13일\n원문 확인 | 일치 | https://example.com/news/1\n구체적인 사실 | 일치 | 날짜와 수\n비교나 판단 | 일치 | 있음\n바로 해 볼 것 | 일치 | 있음\n사진 줄 | 일치 | 글과 같음\n올릴 글만 있음 | 일치 | 있음';
// every: { 비서: 분 간격 } 0이면 오지 않음 · say: 비서의 답을 바꾸는 함수들
async function robots(t, { every, say = {}, roles = Object.keys(every), channels = ['instagram', 'threads', 'facebook'], paints = ['dots', 'gemini', 'grok', 'muse'], minutes = 1500, rule = {}, ed = 1, setup } = {}) {
  const s = await stage(t, { start: NIGHT - 600, roles, channels, ed, rule: { about: 'AI를 배우는 사람', topics: 'AI관련 새로운 기술과 이슈사항', repeat: { days: [0, 1, 2, 3, 4, 5, 6], time: '09:00', lead: 24 }, ...rule } }), { f } = s, log = [];
  await setup?.(s);
  const start = f.now(), put = (x) => log.push(String(Math.floor((f.now() - start) / 60)).padStart(4) + '분 ' + x);
  const jobs = () => f.sql.prepare('SELECT id FROM ieum_job WHERE closed_at IS NULL AND final IS NULL ORDER BY id').all().map((x) => x.id);
  const visit = async (role) => {
    if (role === 'pickle') return;
    for (const id of jobs()) {
      const flow = f.flow(id);
      if (flow.active === role && !flow.blocked) {
        const stage = flow.team.write === role ? 'write' : flow.team.check === role ? 'check' : 'plan', both = stage === 'write' && flow.team.plan === role && !flow.plan;
        let r;
        if (stage === 'plan') r = await s.submit(role, id, (say.plan ?? plan)(f.now(), flow));
        else if (stage === 'write') {
          const body = say.write?.(flow) ?? text;
          await s.as(role, 'ieum_post', { op: 'upload', id, text: body });
          r = await s.submit(role, id, body, { handoff: (both ? (say.plan ?? plan)(f.now(), flow) + '\n' : '') + (say.shots?.(flow) ?? shots) });
        } else r = await s.submit(role, id, (say.check ?? (() => check))(flow));
        put(role + ' ' + stage + (r.again ? ' → 다시: ' + r.message.slice(0, 90) : ''));
      }
      const made = JSON.parse(f.row(id).deliverables ?? '[]');
      if (!f.flow(id).photo_at) continue;
      for (const [i, c] of s.cells(id).entries()) if (c.role === role && ['requested', 'accepted', 'revision'].includes(c.status)) {
        if (!paints.includes(role)) { await s.as(role, 'ieum_files', { op: 'submit', deliverable_id: c.id, fallback_text: '못 만듭니다', reason: '기능 없음' }); put(role + ' 못 그림'); break; }
        const r = await s.sendPhoto(role, id, jpeg(1080, 1350, 400 + 10 * i + log.length), i + 1);
        put(role + ' 사진 ' + (i + 1) + ' ' + r.status);
      }
      const body = s.body();
      for (const c of s.cells(id)) if (made[c.position]?.look === role && c.file_id && ['submitted', 'confirmed'].includes(c.status) && !body.look?.['f' + c.file_id] && s.asked().some(([r]) => r === role)) {
        await s.see(role, id, c.file_id, 'ok', '목록과 같음'); put(role + ' 사진 봄 ' + (c.position + 1));
      }
    }
  };
  let last = '';
  for (let m = 0; m < minutes; m += 5) {
    f.at(m);
    await f.cron();
    for (const [role, gap] of Object.entries(every)) if (gap && m % gap === (role.length * 5) % gap) await visit(role);
    const p = f.sql.prepare('SELECT status,note,approved_by FROM ieum_post ORDER BY id').get(), now = p ? p.status + ' ' + (p.approved_by ?? '') + ' ' + (p.note ?? '') : '';
    if (now !== last) put('글: ' + (last = now));
  }
  for (const x of f.sql.prepare("SELECT kind,role,target,reason,at FROM ieum_manage WHERE kind<>'start' ORDER BY at").all()) log.push(`   챙김 ${Math.floor((x.at - start) / 60)}분 ${x.kind} ${x.role}→${x.target ?? ''} ${x.reason ?? ''}`);
  return { s, f, log, posted: s.meta.posts.length };
}
export { robots, text, shots, plan, check, facts };
