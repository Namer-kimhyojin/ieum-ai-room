// 한마디 창: 작업실 맨 위에서 한 줄로 적으면 계획을 보이고, ‘시작’을 누르면 맡긴다.
// 일은 한 종류다. 끝만 세 갈래 — report 보고(메인이 모아서 보고) · post 게재(글을 써서 올림) · pile 쌓기(지식 노트로 남김)
// 어려운 일만 의논부터 한다(talk). 저장하는 길은 예전 그대로다: 업무(jobs·pickleplan) · 의논(debate) · 게재(content)
// 예) ‘내년 행사 방향을 잡아 줘’ → 보고 · 의논부터 · 듀엣·닷츠 의견 내기 → 피클 정리해 알리기
const askEnds = { report: '보고', post: '게재', pile: '쌓기' };
// 쌓기가 먼저다. 예) ‘인스타 운영 사례를 조사해 쌓아 줘’ → pile
function askEnd(text) {
  const t = String(text || '');
  if (/쌓아|쌓기|지식으로|지식\s*(?:노트|창고)|옵시디언|분야[를을]?\s*채워/.test(t)) return 'pile';
  if (/인스타|쓰레드|스레드|페이스북|SNS|카드\s?뉴스|게시물|게시글|포스팅|홍보\s*글|올릴\s*글/i.test(t)) return 'post';
  return 'report';
}
// 의논하자고 적었나. 예) ‘봄 행사 날짜를 의논해 줘’
const askSaid = (text) => /의논|토론|상의|논의|회의(?:하|해|를\s*(?:하|해|열))|의견을?\s*(?:모아|들어|나눠)/.test(String(text || ''));
// 의논부터 할 만큼 어려운 일인가: 의논하자고 적었거나, 방향·결정·견주기처럼 여럿이 따져야 하는 일
// 문서나 표처럼 만들어 달라는 것이 뚜렷하면 ‘전략·방향’이 들어 있어도 어려운 일로 보지 않는다. 예) ‘마케팅 전략 보고서 써 줘’ → 바로 나누기
const askMake = (text) => /(?:보고서|계획서|기획서|제안서|문서|비교표|표|안내문|공지|초안|목록|요약)(?:[를을로]|으로)?\s*(?:써|작성|만들|정리|뽑아)/.test(String(text || ''));
function askHard(text) {
  const t = String(text || '');
  return askSaid(t) || !askMake(t) && /방향|전략|장단점|우선순위|(?:할지|쓸지|갈지|일지|인지|될지)\s*(?:정해|결정|판단|골라)|결정해|어떻게\s*(?:할지|하면|해야)/.test(t);
}
// 문서 파일로 받을 일인가. 예) ‘3월 운영 보고서 만들어 줘’
const askDoc = (text) => /보고서|계획서|기획서|제안서|문서(?:로|를|\s*(?:만들|작성|정리))/.test(String(text || ''));
// 차례대로 하는 일(문서·쌓기)의 차례와 비서마다 할 일
const askDocOrder = ['gemini', 'dots', 'duet', 'grok', 'muse'];
const askDocDoes = { gemini: '자료 찾기', dots: '자료 확인', duet: '초안 쓰기', grok: '빠진 것 찾기', muse: '글 다듬기' };
const askDocTask = {
  gemini: '이 문서에 쓸 자료를 찾아 출처와 함께 정리해 주세요.',
  dots: '원문과 자료의 사실과 숫자를 확인하고 틀린 곳을 알려 주세요.',
  duet: '앞 단계 결과를 바탕으로 문서의 차례를 잡고 초안을 써 주세요.',
  grok: '초안에서 빠진 것과 다르게 볼 점을 찾아 주세요.',
  muse: '초안을 읽기 쉽게 다듬어 주세요.',
};
// 진행 방식 한 장: 계획 카드에 메인·역할·답이 없을 때·보고·게재를 함께 적는다. 서버가 받는 값만 고르게 한다
// 답을 기다리는 시간(분, 자세히 맡기기의 waitTimes와 같은 네 가지) · 문서 모양(결과 문서 형식) · 올릴 곳 이름
const askWaits = [[30, '30분'], [120, '2시간'], [360, '6시간'], [1440, '하루']];
const askForms = { docx: '워드 문서', html: '웹 문서' };
const askPlaces = { instagram: '인스타그램', threads: '쓰레드', facebook: '페이스북', x: 'X' };
const askWeek = ['일', '월', '화', '수', '목', '금', '토'];
// 정기 발행을 한 줄로. 예) { days: [1, 4], time: '09:00' } → 매주 월·목 09:00
const askRepeat = (r) => (r.days.length === 7 ? '매일' : '매주 ' + [1, 2, 3, 4, 5, 6, 0].filter((d) => r.days.includes(d)).map((d) => askWeek[d]).join('·')) + ' ' + r.time;
// 여럿이 나눠 하기: 한 비서가 이끌며 일을 겹치지 않는 몫으로 나누고, 비서들이(한 비서가 여러 명이어도) 하나씩 집어 동시에 한다(worker/share.js)
// 이끌 수 있는 비서의 차례. 피클은 토큰을 아끼려고, 뮤즈는 게재만 하므로 이끌지 않는다
const askLeads = ['duet', 'gemini', 'dots', 'grok'];
// 나눌 만큼 넓은 일인가. 예) ‘다른 지역 축제 사례를 조사해 줘’
const askWide = (text) => /조사|사례|현황|동향|분석|비교|각각|여러\s*(?:곳|가지|개)|자료를?\s*(?:모아|찾아)|(?:[2-9]|[1-9]\d)\s*(?:가지|개|곳|군데)/.test(String(text || ''));
// 쌓기: 지식 노트로 맡긴다. 메인이 영역을 나누고 비서마다 글을 하나씩 쓴다(ui/vault.js ‘지식 노트 만들기’와 같은 길)
// 계획 짜기. room = { main 메인 비서, on 켜 둔 비서, here 작업실에 들어와 있는 비서, suggest(글) 글에 맞는 비서 }
// room.content는 콘텐츠 설정 { rule { channels, mode, repeat }, accounts [{ channel, connected }] }. 아직 읽지 못했으면 없다
// pick은 사용자가 계획 카드에서 바꾼 것 { end 끝, talk 의논부터, doc 문서 파일로, form 문서 모양, wait 기다리는 분, who, post, to 올릴 곳, at 올릴 시각(초), approve 승인, more 자세한 내용 }
// pick.from은 이어 갈 글 { ref { job } · { room } · { note }, label '업무 #7', title, text }. 결과물 화면의 ‘이어서 맡기기’가 넣는다(ui/results.js)
// kind는 보내는 길이다 — job 보통 일 · talk 의논 · doc 문서로 보고 · content 게재 · pile 쌓기
function askPlan(raw, room, pick = {}) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if ([...text].length < 2) throw Error('무엇을 맡길지 한 줄로 적어 주세요.');
  const on = workers.filter((k) => (room.on || []).includes(k));
  if (!on.length) throw Error('켜 둔 비서가 없습니다. 쉬는 비서를 먼저 깨워 주세요.');
  const end = Object.hasOwn(askEnds, pick.end) ? pick.end : askEnd(text), main = room.main || 'pickle';
  // 긴 일: ‘매주·꾸준히·10편 연재’처럼 여러 날 이어지는 일은 회차로 나눠 이어 간다(ui/course.js · worker/course.js)
  const long = typeof pick.long === 'boolean' ? pick.long : courseLong(text);
  const talk = long ? false : typeof pick.talk === 'boolean' ? pick.talk : askHard(text);
  const doc = end === 'report' && !talk && !long && (typeof pick.doc === 'boolean' ? pick.doc : askDoc(text));
  const kind = long ? 'course' : talk ? 'talk' : end === 'post' ? 'content' : end === 'pile' ? 'pile' : doc ? 'doc' : 'job';
  const chosen = Array.isArray(pick.who) ? on.filter((k) => pick.who.includes(k)) : null;
  const more = [...String(pick.more || '').trim()].slice(0, 2000).join('');
  const plan = { end, talk, long, doc, kind, text, more, title: [...text].slice(0, kind === 'talk' ? 120 : 160).join(''), who: [], pickable: kind === 'content' ? [] : on, main, mains: [main, ...(main === 'pickle' ? [] : ['pickle']), ...on.filter((k) => k !== main && (room.here || []).includes(k))], lead: false, post: false, cards: 0, note: '', from: pick.from || null,
    wait: ['talk', 'content', 'course'].includes(kind) ? null : askWaits.some(([m]) => m === pick.wait) ? pick.wait : 120, form: null, way: [], places: [], to: [], sent: {}, approve: null, at: null, block: '' };
  const M = names[main], Mi = M + askJosa(M, '이', '가'), list = (ks) => ks.map((k) => names[k]).join('·');
  const waited = plan.wait && askWaits.find(([m]) => m === plan.wait)[1], again = ' 뒤 다시 부르고 30분 뒤 한 번 더 부릅니다. 그래도 없으면 ';
  // 나눠 하기를 이끌 비서: 작업실에 들어와 있는 비서 가운데 앞 차례. 없으면 고를 수 없다
  const leader = ['job', 'pile'].includes(kind) ? askLeads.find((k) => on.includes(k) && (room.here || []).includes(k) && (!chosen?.length || chosen.includes(k))) : null;
  plan.shareable = !!leader;
  plan.share = !!leader && (typeof pick.share === 'boolean' ? pick.share : kind === 'job' && !chosen?.length && askWide(text));
  // 지시 다듬기(worker/refine.js): 지금 들어와 있는 비서 하나가 짧은 지시를 작업 지시서로 바꾼다. 의논과 게재는 저마다 첫 단계가 그 일을 한다
  plan.refinable = ['job', 'pile', 'doc', 'course'].includes(kind) && on.some((k) => k !== 'muse' && (room.here || []).includes(k));
  plan.refine = plan.refinable && pick.refine !== false;
  if (kind === 'course') askCourse(plan, room, pick, chosen);
  else if (plan.share) {
    const L = names[leader], Li = L + askJosa(L, '이', '가');
    plan.who = chosen || [];
    plan.leader = leader;
    plan.steps = [{ k: leader, does: '겹치지 않게 나누기' }, { k: null, does: '하나씩 맡아 동시에 하기' }, { k: leader, does: '하나로 합치기' }, { k: main, does: end === 'pile' ? '확인해 알리기' : '보고' }];
    plan.note = Li + ' 일을 몫으로 나누면 비서들이 하나씩 집어 동시에 합니다. 먼저 집은 비서만 하므로 같은 일을 두 번 하지 않습니다' + (end === 'pile' ? '. 합친 글은 지식 창고에 저절로 들어갑니다' : '');
    plan.way = [['이끄는 비서', Li + ' 나누고 마지막에 한 편으로 합칩니다'], ['역할', (plan.who.length ? list(plan.who) + askJosa(list(plan.who), '이', '가') : '지금 일할 수 있는 비서들이') + ' 몫을 하나씩 맡습니다. PC에서 도는 비서는 여러 명이 함께 합니다'],
      ['겹치지 않게', '내용이 비슷한 몫은 이음이 받지 않고, 한 몫은 한 비서만 집을 수 있습니다'], ['답이 없으면', '40분 안에 내지 않은 몫은 다른 비서에게 다시 내놓습니다'],
      ['사용량', '빨리 끝나는 대신, 한 비서가 혼자 할 때보다 사용량이 더 듭니다'], ['보고', Mi + ' 합친 글로 ' + (end === 'pile' ? '확인해 알립니다' : '보고합니다')]];
  }
  else if (kind === 'job') {
    // 고르지 않으면 메인이 일을 나눈다. 한 명에게 바로 보내면 할 일도 확인 단계도 없이 가서 결과가 얕아진다
    plan.who = chosen || [];
    plan.lead = !plan.who.length;
    const hint = (room.suggest ? room.suggest(text) : []).filter((k) => on.includes(k) && k !== main);
    plan.steps = plan.lead
      ? [{ k: main, does: '알맞은 비서 고르기' }, { k: null, does: '맡은 일 하기' }, { k: main, does: '모아서 보고' }]
      : [...plan.who.map((k) => ({ k, does: '맡은 일 하기' })), { k: main, does: '모아서 보고' }];
    plan.note = plan.lead ? names[main] + askJosa(names[main], '이', '가') + ' 일을 나누고 비서마다 할 일을 적어 맡깁니다. 바로 맡기려면 ‘함께할 비서’에서 고르세요' + (hint.length ? '(예: ' + names[hint[0]] + ')' : '') : names[main] + askJosa(names[main], '을', '를') + ' 거치지 않고 고른 비서에게 바로 맡깁니다';
    plan.way = plan.lead
      ? [['메인', Mi + ' 일을 나누고 늦으면 챙깁니다. ' + Mi + ' 1시간 안에 나누지 않으면 이음이 대신 나눕니다'], ['역할', Mi + ' 알맞은 비서를 고르고 비서마다 할 일을 적어 맡깁니다'], ['답이 없으면', waited + again + '다른 비서에게 넘깁니다']]
      : [['메인', M + askJosa(M, '을', '를') + ' 거치지 않고 바로 맡깁니다. 마지막 보고만 ' + Mi + ' 합니다'], ['역할', '고른 비서(' + list(plan.who) + ')에게 같은 일을 맡깁니다'], ['답이 없으면', waited + again + '내가 고른 비서라 넘기기 전에 나에게 묻습니다']];
    plan.way.push(['보고', Mi + ' 결과를 모아 한 장으로 보고합니다']);
  } else if (kind === 'talk') {
    const here = on.filter((k) => (room.here || []).includes(k));
    plan.who = chosen || (here.length ? here : on);
    if (!plan.who.length) throw Error('함께 의논할 비서를 한 명 이상 고르세요.');
    plan.steps = [...plan.who.map((k) => ({ k, does: '의견 내기' })), { k: main, does: '정리해 알리기' }];
    plan.note = (askSaid(text) ? '' : '어려운 일로 보여 의논부터 합니다. ') + '모두 같은 자격으로 두 번씩 의견을 주고받습니다' +
      (end === 'report' ? '' : '. 의논이 끝난 뒤 ' + (end === 'post' ? '글 쓰기' : '쌓기') + '는 다시 맡겨 주세요');
    plan.way = [['메인', Mi + ' 의견을 정리해 알립니다'], ['역할', list(plan.who) + askJosa(list(plan.who), '이', '가') + ' 같은 자격으로 두 번씩 의견을 냅니다']];
  } else if (kind === 'doc') {
    const base = ['dots', 'duet', 'muse'].filter((k) => on.includes(k)), want = chosen || (base.length ? base : on.slice(0, 1));
    plan.who = askDocOrder.filter((k) => want.includes(k));
    if (!plan.who.length) throw Error('문서를 만들 비서를 한 명 이상 고르세요.');
    plan.steps = [...plan.who.map((k) => ({ k, does: askDocDoes[k] })), { k: main, does: '문서로 묶어 보고' }];
    plan.form = Object.hasOwn(askForms, pick.form) ? pick.form : 'docx';
    plan.note = plan.who.length > 1 ? '차례대로 합니다. 한 단계에 ' + waited + '까지 기다립니다' : '';
    plan.way = [['메인', Mi + ' 차례를 챙기고 마지막에 보고합니다'], ['역할', plan.who.map((k) => names[k] + ' ' + askDocDoes[k]).join(' → ')],
      ['답이 없으면', '한 단계에 ' + waited + '까지 기다린 뒤 다시 부르고 30분 뒤 한 번 더 부릅니다. 그래도 없으면 넘기기 전에 나에게 묻습니다'],
      ['보고', '결과 문서 담당 비서가 ' + askForms[plan.form] + '로 묶고 ' + Mi + ' 보고합니다. ' + Mi + ' 2시간 안에 보고하지 않으면 그 문서로 이음이 마감합니다']];
  } else if (kind === 'pile') {
    plan.who = chosen || [];
    plan.lead = true;
    plan.steps = [{ k: main, does: '조사할 영역 나누기' }, ...(plan.who.length ? plan.who.map((k) => ({ k, does: '맡은 영역을 조사해 글 쓰기' })) : [{ k: null, does: '맡은 영역을 조사해 글 쓰기' }]), { k: main, does: '확인해 알리기' }];
    // 쌓기(지식 노트)만은 넘기지 않아도 지식 창고에 들어간다(worker/knowledge.js knowledgeSync). 보고·게재로 끝난 일은 결과물 선반에서 넘겨야 들어간다
    plan.note = '비서마다 영역을 나눠 조사하고 출처를 단 글을 하나씩 씁니다. 지식 노트는 다 쓰면 지식 창고에 저절로 들어가고, 연결해 둔 옵시디언 폴더에도 들어갑니다';
    plan.way = [['메인', Mi + ' 조사할 영역을 나누고 늦으면 챙깁니다'], ['역할', Mi + ' 조사할 영역을 나누고 비서마다 글을 하나씩 씁니다' + (plan.who.length ? '(' + list(plan.who) + ')' : '')],
      ['답이 없으면', waited + again + (plan.who.length ? '내가 고른 비서라 넘기기 전에 나에게 묻습니다' : '다른 비서에게 넘깁니다')], ['보고', Mi + ' 글을 확인하면 넘기지 않아도 지식 창고에 글로 들어갑니다']];
  } else {
    plan.post = typeof pick.post === 'boolean' ? pick.post : /올려|올리[고는자]|게시해|게시까지|게시하|포스팅해|발행/.test(text);
    plan.cards = /카드\s?뉴스/.test(text) ? 5 : 0;
    plan.steps = [{ k: null, does: '주제와 사실' }, { k: null, does: '글과 그림' }, ...(plan.post ? [{ k: null, does: '올리기' }] : [])];
    plan.note = plan.post ? '글과 그림이 다 되면 콘텐츠 화면에 정해 둔 대로 올라갑니다' : '초안만 만듭니다. 저절로 올라가지 않습니다';
    // 올릴 곳·시각·승인은 저장해 둔 설정이 기본이고, 이 글만 바꿀 수 있다(바꾼 것만 보낸다)
    const c = room.content, rule = c?.rule;
    plan.places = c ? c.accounts.filter((a) => a.connected).map((a) => a.channel) : [];
    const to = Array.isArray(pick.to) ? plan.places.filter((k) => pick.to.includes(k)) : [];
    plan.to = to.length ? to : plan.places.filter((k) => rule?.channels.includes(k));
    if (to.length) plan.sent.channels = to;
    if (plan.post) {
      // 이 글만 ‘내 승인 뒤’로 조일 수 있다. 승인 없이 올리기는 콘텐츠 설정에서만 켠다(서버도 같은 규칙)
      plan.loose = rule?.mode === 'auto';
      plan.approve = plan.loose && pick.approve === 'review' ? 'review' : rule?.mode ?? null;
      if (plan.approve && plan.approve !== rule?.mode) plan.sent.mode = plan.approve;
      plan.at = Number.isSafeInteger(pick.at) && pick.at > 0 ? pick.at : null;
      if (plan.at) plan.sent.publish_at = plan.at;
    }
    plan.block = !c ? '' : !rule ? '콘텐츠 화면에서 계정 소개와 올릴 곳을 먼저 저장해야 글을 맡길 수 있습니다' : plan.places.length ? '' : '올릴 계정이 연결되어 있지 않습니다. 콘텐츠 화면에서 한 곳 이상 연결하세요';
    plan.way = [['역할', '한 비서가 주제와 사실을 정하고, 다른 한 비서가 글과 그림을 함께 만듭니다. 이음이 숫자와 날짜를 맞춰 봅니다'], ['답이 없으면', '15분 안에 열지 않은 비서의 일은 요즘 오는 다른 비서에게 넘깁니다'],
      ['올리는 이', plan.post ? '이음이 연결해 둔 내 계정으로 직접 올립니다. 비서는 글과 사진만 만듭니다' : '초안만 만듭니다. 올리지 않습니다'],
      ...(c ? [['정기 발행', rule?.repeat ? askRepeat(rule.repeat) + '에 저절로 한 건씩 만듭니다. 콘텐츠 화면의 설정에서 바꿉니다' : '꺼져 있습니다. 콘텐츠 화면의 설정에서 요일과 시각을 정합니다']] : [])];
  }
  if (plan.refine) {
    const picks = plan.lead && !plan.share && !plan.who.length;
    if (kind !== 'course') {
      // 담당을 정하지 않은 일은 지시서를 쓰는 비서가 담당까지 정한다. 메인은 마지막 보고만 한다
      if (plan.lead && !plan.share) plan.steps.shift();
      plan.steps.unshift({ k: null, does: picks ? '지시서 쓰고 담당 정하기' : '지시서 쓰기' });
      if (plan.lead && !plan.share) {
        plan.way = plan.way.filter(([k]) => k !== '메인').map(([k, v]) => (k === '역할' ? [k, picks ? '지시서를 쓰는 비서가 알맞은 비서를 1~3명 고르고 저마다 할 일을 적습니다' : '지시서를 쓰는 비서가 고른 비서(' + list(plan.who) + ')마다 할 일을 적습니다'] : [k, v]));
        if (kind === 'job') plan.note = '적은 말을 자세한 지시서로 바꾼 뒤, 그 일에 맞는 비서에게 맡깁니다. 바로 정하려면 ‘함께할 비서’에서 고르세요';
      }
    }
    plan.way.unshift(['지시서', '비서 하나가 적은 말을 목적·꼭 담을 것·결과 모양·기준까지 적은 지시서로 바꿔 넘깁니다. 내가 한 말은 그대로 함께 갑니다. 15분 안에 안 오면 적은 말 그대로 시작합니다']);
  }
  return plan;
}
// 긴 일의 계획: 적은 말에서 협업 방식·요일·회차를 골라 제안하고, 사용자가 바꾼 것(pick.way·days·time·turns·first·approve)을 따른다
// 예) ‘매주 월·목 빵 이야기를 10편 연재해 줘’ + 게재 → 이어지는 글 · 매주 월·목 09:00 · 10회
function askCourse(plan, room, pick, chosen) {
  const { end, text, main } = plan, ways = courseWays[end], best = courseSuggest(text, end), way = Object.hasOwn(ways, pick.way) ? pick.way : best, w = ways[way];
  const said = courseRepeat(text, end), days = Array.isArray(pick.days) && pick.days.length ? [...pick.days].sort() : said.days;
  const repeat = { days, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(pick.time || '') ? pick.time : said.time };
  const turns = Number.isInteger(pick.turns) ? pick.turns : courseTurns(text, repeat);
  plan.course = { way, best, ways, repeat, turns, first: pick.first === 'slot' ? 'slot' : 'now' };
  const M = names[main], able = chosen?.length ? chosen : plan.pickable, seats = courseSeats(w, able);
  plan.who = chosen || [];
  if (end === 'post') {
    const c = room.content, rule = c?.rule;
    plan.pickable = [];
    plan.who = [];
    plan.steps = [{ k: null, does: way === 'digest' ? '창고의 글로 쓰기' : '이야기 골라 쓰기' }, { k: null, does: '다듬기' }, { k: null, does: '그림 만들기' }];
    plan.places = c ? c.accounts.filter((a) => a.connected).map((a) => a.channel) : [];
    plan.to = plan.places.filter((k) => rule?.channels.includes(k));
    plan.loose = rule?.mode === 'auto';
    plan.approve = plan.loose && pick.approve === 'review' ? 'review' : rule?.mode ?? null;
    plan.block = !c ? '' : !rule ? '콘텐츠 화면에서 계정 소개와 올릴 곳을 먼저 저장해야 글을 맡길 수 있습니다' : plan.places.length ? '' : '올릴 계정이 연결되어 있지 않습니다. 콘텐츠 화면에서 한 곳 이상 연결하세요';
    if (rule?.repeat) plan.note = '정기 발행도 ' + askRepeat(rule.repeat) + '에 따로 올라갑니다. 하나만 쓰려면 콘텐츠 설정에서 정기 발행을 끄세요';
  } else if (seats.length) plan.steps = seats.map((s) => ({ k: s.role, does: s.does }));
  else plan.steps = [{ k: main, does: '부분 나누기' }, ...(plan.who.length ? plan.who.map((k) => ({ k, does: '맡은 부분 하기' })) : [{ k: null, does: '맡은 부분 하기' }]), { k: main, does: '모아서 마치기' }];
  plan.way = [['언제', courseEvery(repeat) + ' · 모두 ' + turns + '회' + (plan.course.first === 'now' ? '. 1회차는 바로 시작합니다' : '')],
    ['이어 가기', '끝난 회차의 요점과 다음 할 일만 다음 회차에 넘깁니다. 지난 글을 통째로 다시 읽지 않아 토큰을 아낍니다'],
    ['막히면', '답이 없는 비서는 다시 부르고 다른 비서에게 넘깁니다. 두 회차가 잇달아 끝나지 못하면 쉬면서 나에게 묻습니다'],
    ['마치면', end === 'post' ? '정한 시각에 이음이 내 계정으로 올립니다. 앞에서 다룬 이야기는 다음 글에서 뺍니다' : (seats.length ? '마지막 비서의 글을 이음이 바로 마감합니다. ' : M + askJosa(M, '이', '가') + ' 모아서 마칩니다. ') + (end === 'pile' ? '회차마다 지식 창고에 저절로 쌓입니다' : '회차마다 결과물 선반에 놓이고, 내가 넘긴 것만 지식 창고에 쌓입니다')]];
}
// 받침에 맞춘 조사만. 예) askJosa('듀엣', '이', '가') → 이
const askJosa = (word, a, b) => ((word.charCodeAt(word.length - 1) - 0xac00) % 28 ? a : b);
// 이어 갈 글을 비서가 읽을 글 뒤에 붙인다. 긴 글은 앞부분만. 예) { label: '업무 #7', title: '지원 조사', text: '…' } → '\n\n[이어 갈 글 · 업무 #7] 지원 조사\n…'
const askBase = (from, max = 4000) => (from ? '\n\n[이어 갈 글 · ' + from.label + '] ' + from.title + '\n' + ([...from.text].length > max ? [...from.text].slice(0, max).join('') + '\n(뒷부분은 줄였습니다)' : from.text) : '');
// 서버에 보낼 것. 길마다 지금 있는 것을 그대로 쓴다. 예) 의논 → { path: 'debate', body: { action: 'create', … } }
function askSend(plan, request) {
  const sent = askRoute(plan, request);
  return plan.refine && ['jobs', 'pickleplan'].includes(sent.path) ? { ...sent, body: { ...sent.body, refine: true } } : sent;
}
function askRoute(plan, request) {
  const { kind, text, who, more, from } = plan, told = text + (more ? '\n\n자세한 내용:\n' + more : ''), source = told + askBase(from);
  // 무엇에 이어서 하는 일인지 제목에 남긴다. 예) ‘표로 바꿔 줘 · ‘지원 조사’에 이어서’
  const title = from ? [...text].slice(0, 70).join('') + ' · ‘' + [...from.title].slice(0, 30).join('') + '’에 이어서' : plan.title;
  // 기다리는 시간: 2시간은 서버 기본값이라 바꿨을 때만 보낸다
  const wait = plan.wait && plan.wait !== 120 ? { delay_minutes: plan.wait } : {};
  if (kind === 'course') { const c = plan.course; return { path: 'course', body: { action: 'create', request_id: request, title: [...title].slice(0, 120).join(''), aim: from ? [...told].slice(0, 1000).join('') + askBase(from, 800) : [...source].slice(0, 2000).join(''), axis: plan.end, way: c.way, repeat: c.repeat, turns: c.turns,
    ...(who.length ? { roles: who } : {}), ...(c.first === 'slot' ? { first: 'slot' } : {}), ...(plan.end === 'post' && plan.loose && plan.approve === 'review' ? { review: true } : {}) } }; }
  if (kind === 'talk') return { path: 'debate', body: { ...officeTalk({ title, goal: [text === title ? '' : text, more].filter(Boolean).join('\n\n') + askBase(from, 1000), roles: who, rounds: 2 }), request_id: request } };
  if (kind === 'content') return { path: 'content', body: { action: 'start', request_id: request, topic: [...(text + (more ? ' · ' + more.replace(/\s+/g, ' ') : ''))].slice(0, 500).join(''), ...(plan.sent.channels ? { channels: plan.sent.channels } : {}), ...(plan.sent.publish_at ? { publish_at: plan.sent.publish_at } : {}), ...(plan.sent.mode ? { mode: plan.sent.mode } : {}),
    ...(plan.post ? {} : { draft: true }), ...(plan.cards ? { cards: plan.cards } : {}), ...(from ? { from: from.ref } : {}) } };
  // 쌓기: 지식 노트 규칙을 붙여야 ‘지식 노트 받기’와 꼬리표·분야가 생긴다(shared/vault-note.js)
  if (plan.share) return { path: 'jobs', body: { title: kind === 'pile' ? [...('지식 노트 · ' + title)].slice(0, 120).join('') : title, source, roles: [plan.leader], workflow: 'sequential', share: who.length ? { crew: who } : true, request_id: request,
    ...(kind === 'pile' && typeof knowledgeDirective === 'function' ? { directive: knowledgeDirective() } : {}), ...wait } };
  if (kind === 'pile') return { path: 'pickleplan', body: { action: 'create', request_id: request, title: [...('지식 노트 · ' + title)].slice(0, 120).join(''), source: '주제: ' + text + (more ? '\n\n꼭 다룰 것:\n' + more : '') + askBase(from),
    directive: typeof knowledgeDirective === 'function' ? knowledgeDirective() : '', roles: who.length ? who : plan.pickable, roles_locked: !!who.length, workflow: 'parallel', dispatch: true, ...wait } };
  if (kind === 'job' && plan.lead) return { path: 'pickleplan', body: { action: 'create', request_id: request, title, source, roles: plan.pickable, roles_locked: false, dispatch: true, ...wait } };
  if (kind === 'job') return { path: 'jobs', body: { title, source, roles: who, request_id: request, dispatch: true, ...wait } };
  // 차례대로 하는 일: 문서로 보고
  const many = who.length > 1;
  return { path: 'jobs', body: { title, source, roles: who, request_id: request,
    ...(many ? { workflow: 'sequential', order: who, delay_minutes: plan.wait || 120 } : { dispatch: true, ...wait }),
    tasks: Object.fromEntries(who.map((k) => [k, askDocTask[k]])), report: { role: 'agent', format: plan.form || 'docx' } } };
}
// 맡긴 뒤 알림. 예) 보고 → ‘맡겼습니다. 닷츠가 일을 시작합니다.’
function askDone(plan) {
  const list = plan.who.map((k) => names[k]).join('·'), main = names[plan.steps[plan.steps.length - 1].k] || '피클';
  if (plan.refine && plan.kind !== 'course') return '맡겼습니다. 비서 하나가 자세한 지시서로 바꾼 뒤 ' + (plan.share ? '비서들이 나눠 동시에 합니다.' : plan.who.length ? list + askJosa(list, '이', '가') + ' 시작합니다.' : '알맞은 비서에게 맡깁니다.');
  if (plan.kind === 'course') return '긴 일을 시작했습니다. ' + (plan.course.first === 'now' ? '1회차를 바로 맡겼고, ' : '') + courseEvery(plan.course.repeat) + '에 이어 갑니다.';
  if (plan.kind === 'talk') return '의논을 열었습니다. ' + list + askJosa(list, '이', '가') + ' 차례가 오면 의견을 냅니다.';
  if (plan.kind === 'content') return '맡겼습니다. ' + (plan.post ? '글이 준비되면 콘텐츠 화면에서 볼 수 있습니다.' : '다 되면 콘텐츠 화면의 초안에 남습니다.');
  if (plan.kind === 'doc') return '맡겼습니다. ' + names[plan.who[0]] + '부터 차례로 하고, 다 되면 문서로 받습니다.';
  if (plan.share) return '맡겼습니다. ' + names[plan.leader] + askJosa(names[plan.leader], '이', '가') + ' 일을 나누면 비서들이 하나씩 맡아 동시에 합니다.';
  if (plan.kind === 'pile') return '맡겼습니다. ' + main + askJosa(main, '이', '가') + ' 조사할 영역을 나눠 맡기고, 다 쓰면 지식 창고에 저절로 쌓입니다.';
  return plan.lead ? '맡겼습니다. ' + main + askJosa(main, '이', '가') + ' 알맞은 비서에게 나눠 맡깁니다.' : '맡겼습니다. ' + list + askJosa(list, '이', '가') + ' 일을 시작합니다.';
}
// 정해 둔 것 한눈에: 접어 둔 칸에서 무엇을 골랐는지 [이름, 값]으로. 이름은 접어 둔 줄의 이름과 같다(누르면 그 줄로 간다)
// 예) 보고 → [['시작 방법', '바로 나누기'], ['함께할 비서', '피클이 고름'], ['결과 문서', '한 장 보고'], ['기다리는 시간', '2시간']]
function askFacts(plan, timed = false) {
  const list = (ks) => ks.map((k) => names[k]).join('·'), places = () => ['올릴 곳', plan.to.map((k) => askPlaces[k]).join('·') || '정해 둔 곳'];
  const approve = () => (plan.approve ? [['승인', plan.approve === 'auto' ? '승인 없이' : '내 승인 뒤']] : []), two = (n) => String(n).padStart(2, '0');
  if (plan.kind === 'course') {
    const c = plan.course;
    return [['요일', courseEvery(c.repeat)], ['모두', c.turns + '회'], ['1회차', c.first === 'now' ? '지금 바로' : '정한 요일부터'], ...(plan.end === 'post' ? [places(), ...approve()] : plan.who.length ? [['함께할 비서', list(plan.who)]] : [])];
  }
  const start = ['시작 방법', plan.talk ? '의논부터' : plan.share ? '여럿이 나눠 하기' : '바로 나누기'], at = plan.at ? new Date(plan.at * 1000) : null;
  if (plan.kind === 'content') return [start, ['어디까지', plan.post ? '게시까지' : '초안만'], places(), ...(plan.post ? [['올릴 때', at ? `${at.getMonth() + 1}월 ${at.getDate()}일 ${two(at.getHours())}:${two(at.getMinutes())}` : timed ? '시각을 고르세요' : '다 되면 바로'], ...approve()] : [])];
  return [start, ['함께할 비서', plan.who.length ? list(plan.who) : plan.share ? '일할 수 있는 모두' : plan.refine && !plan.long ? '지시서에서 고름' : names[plan.main] + askJosa(names[plan.main], '이', '가') + ' 고름'],
    ...(plan.refinable ? [['지시서', plan.refine ? '자세히 바꿔서' : '적은 말 그대로']] : []), ...(plan.end === 'report' && !plan.talk ? [['결과 문서', plan.form ? askForms[plan.form] : '한 장 보고']] : []), ...(plan.wait ? [['기다리는 시간', askWaits.find(([m]) => m === plan.wait)[1]]] : [])];
}
// 지난번처럼: 내가 한마디로 적어 맡겼던 말 두 가지(새것부터). 비서가 나눈 일이나 저절로 만든 일은 원문이 제목으로 시작하지 않아 빠진다
function askAgain(jobs) {
  const out = [];
  for (const j of [...(jobs || [])].sort((a, b) => b.id - a.id)) {
    const title = String(j.title || '').trim();
    if ([...title].length < 6 || /회차$/.test(title) || !String(j.source || '').replace(/\s+/g, ' ').trim().startsWith(title) || out.includes(title)) continue;
    if (out.push(title) === 2) break;
  }
  return out;
}
// 맡긴 뒤 어디서 보나
const askSee = { course: ['#course', '긴 일에서 보기'], talk: ['#debate', '의논방에서 보기'], content: ['#content', '게재에서 보기'] };
const ask = (() => {
  let text = '', plan = null, pick = {}, bad = '', busy = false, request = null, content, loading = null, fold = false, said = null, born = false, from = null;
  // 앞의 셋은 세 축(지식 쌓기 · SNS 게재 · 이어 가는 일), 뒤의 둘은 한 번에 끝나는 일
  const samples = ['매주 지원사업 소식을 조사해 쌓아 줘', '매주 월·목 우리 일 이야기를 SNS에 10편 연재해 줘', '두 달 동안 매주 사업 안내서를 한 장씩 써 줘', '토요일 강연 안내문 써 줘', '내년 행사 방향을 잡아 줘'];
  // 이어 갈 글이 있을 때의 보기
  const follow = ['한 장으로 줄여 줘', '빠진 것을 더 조사해 줘', '안내문으로 써 줘', '이 내용으로 의논해 줘'];
  const posts = (p) => p?.kind === 'content' || p?.kind === 'course' && p.end === 'post';
  const op = (label, value, id = '', cls = 'light', more = '') => `<button type="button" class="${cls}" data-action="ask-op" data-value="${value}"${id === '' ? '' : ` data-id="${id}"`}${more}>${label}</button>`;
  const chip = (label, value, id, on) => op(label, value, id, 'ask-chip', ` aria-pressed="${on}"`);
  // 지금 방의 모습: 메인, 켜 둔 비서, 들어와 있는 비서
  function room() {
    const off = state?.role_off || [], rows = typeof office !== 'undefined' ? office.rows() : [];
    // 맡길 수 있는 비서: 켜 두었고 한 번이라도 들어온 비서. 문 밖에 있는(연결한 적 없는) 비서에게 맡기면 일이 멈춘다
    const out = rows.filter((r) => r.place === 'door').map((r) => r.k);
    const awake = workers.filter((k) => !off.includes(k)), able = awake.filter((k) => !out.includes(k));
    return { main: typeof mainRole === 'function' ? mainRole() : 'pickle', on: able.length ? able : awake,
      here: rows.filter((r) => ['bench', 'meet'].includes(r.place) && r.mood !== 'lost').map((r) => r.k),
      suggest: (t) => (typeof suggestRoles === 'function' ? suggestRoles(t, t) : []), content };
  }
  // 게재 계획이면 콘텐츠 설정(올릴 곳·승인·정기 발행)을 읽어 와 계획에 담는다. 읽어 둔 것은 다음 계획에도 쓰고 뒤에서 새로 읽는다
  function settings() {
    if (loading || typeof api !== 'function') return loading;
    loading = Promise.resolve().then(() => api('content', { action: 'overview' })).then((v) => { content = v ? { rule: v.rule ?? null, accounts: v.accounts || [] } : content; }, () => {})
      .then(() => { loading = null; if (posts(plan)) { draft(false); render(); } });
    return loading;
  }
  const ready = () => loading || Promise.resolve();
  function draft(read = true) {
    try {
      // 올릴 시각: ‘시각 정하기’를 골라 적은 때만 담는다. 예) 2026-12-30T09:00 → 초
      const at = pick.when === 'at' && pick.atText ? Math.floor(new Date(pick.atText).getTime() / 1000) : null;
      plan = askPlan(text, room(), { ...pick, from, at: Number.isFinite(at) ? at : null });
      bad = '';
      if (read && posts(plan) && content === undefined) settings();
    } catch (e) {
      // 끝이나 의논을 바꿔 비서가 맞지 않게 됐으면 고른 비서를 풀고 다시 짠다
      if (pick.who) { delete pick.who; return draft(read); }
      plan = null;
      bad = e.message;
    }
  }
  const step = (s) => `<li>${s.k ? avatar(s.k) : '<span class="ask-any" aria-hidden="true"></span>'}<b>${s.k ? names[s.k] : '알맞은 비서'}</b><small>${s.does}</small></li>`;
  function card() {
    if (!plan) return '';
    const who = plan.pickable.length
      ? `<div class="ask-line" role="group" aria-label="함께할 비서"><span>함께할 비서</span>${plan.pickable.map((k) => chip(names[k], 'who', k, plan.who.includes(k))).join('')}</div>` : '';
    const line = (label, chips) => `<div class="ask-line" role="group" aria-label="${label}"><span>${label}</span>${chips}</div>`;
    const post = plan.kind === 'content' ? line('어디까지', chip('초안만', 'post', 'no', !plan.post) + chip('게시까지', 'post', 'yes', plan.post)) : '';
    // 보고로 끝나는 일만 결과 문서를 고른다(의논부터 하면 메인이 정리해 알린다)
    const shape = plan.end === 'report' && !plan.talk ? line('결과 문서', chip('한 장 보고', 'doc', 'no', !plan.doc) + Object.entries(askForms).map(([k, name]) => chip(name, 'doc', k, plan.form === k)).join('')) : '';
    // 게재: 올릴 곳은 연결한 곳만 고른다. 올릴 때와 승인은 게시까지 할 때만 묻는다
    const off = (content?.accounts || []).filter((a) => !a.connected).map((a) => `<button type="button" class="ask-chip" disabled>${askPlaces[a.channel] || h(a.name)} · 연결 전</button>`).join('');
    const where = plan.kind === 'content' && plan.places.length ? line('올릴 곳', plan.places.map((k) => chip(askPlaces[k], 'to', k, plan.to.includes(k))).join('') + off) : '';
    const timed = pick.when === 'at';
    const when = plan.kind === 'content' && plan.post && plan.places.length ? line('올릴 때', chip('다 되면 바로', 'when', 'now', !timed) + chip('시각 정하기', 'when', 'at', timed) +
      (timed ? `<input id="ask-at" type="datetime-local" aria-label="올릴 시각" value="${h(pick.atText || '')}">` : '')) : '';
    const approve = posts(plan) && (plan.post || plan.long) && plan.approve ? line('승인', chip('내 승인 뒤', 'approve', 'review', plan.approve === 'review') +
      (plan.loose ? chip('승인 없이', 'approve', 'auto', plan.approve === 'auto') : '<button type="button" class="ask-chip" disabled>승인 없이 · 콘텐츠 설정에서 켭니다</button>')) : '';
    // 메인은 협업실에 한 명이다. 다른 비서를 누르면 작업실의 ‘메인으로 삼기’ 확인으로 간다
    const lead = `<div class="ask-line" role="group" aria-label="메인"><span>메인</span>` + plan.mains.map((k) => (k === plan.main
      ? `<button type="button" class="ask-chip" aria-pressed="true">${names[k]}</button>`
      : `<button type="button" class="ask-chip" data-action="office-op" data-value="main" data-id="${k}" aria-pressed="false">${names[k]}</button>`)).join('') +
      `<small class="ask-hint">메인은 협업실에 한 명입니다. 바꾸면 진행 중인 일도 새 메인이 챙깁니다</small></div>`;
    const long = line('얼마나', chip('한 번', 'long', 'no', !plan.long) + chip('꾸준히 이어서', 'long', 'yes', plan.long));
    const course = plan.long ? courseFields(line) : '';
    const wait = plan.wait ? line('기다리는 시간', askWaits.map(([m, name]) => chip(name, 'wait', m, plan.wait === m)).join('')) : '';
    const way = `<dl class="ask-way" aria-label="진행 방식">${plan.way.map(([k, v]) => `<dt>${k}</dt><dd>${h(v)}</dd>`).join('')}</dl>`;
    const facts = `<ul class="ask-facts" aria-label="정해 둔 것">${askFacts(plan, timed).map(([k, v]) => `<li>${op(`<small>${k}</small><b>${h(v)}</b>`, 'open', k, 'ask-fact', ' aria-controls="ask-fold"')}</li>`).join('')}</ul>`;
    const talk = plan.long ? '' : line('시작 방법', chip('바로 나누기', 'talk', 'no', !plan.talk && !plan.share) + (plan.shareable ? chip('여럿이 나눠 하기', 'talk', 'share', plan.share) : '') + chip('의논부터', 'talk', 'yes', plan.talk));
    const brief = plan.refinable && !plan.long ? line('지시서', chip('자세히 바꿔서', 'refine', 'yes', plan.refine) + chip('적은 말 그대로', 'refine', 'no', !plan.refine)) : '';
    const block = plan.block ? `<p class="ask-bad" role="alert">${h(plan.block)}. <a class="inline-link" href="#content-${content?.rule ? 'accounts' : 'rule'}">${content?.rule ? '계정 연결하기' : '콘텐츠 설정 열기'}</a></p>` : '';
    // 처음 펼칠 때만 떠오르게 한다. 고를 때마다 다시 그리므로 그대로 두면 누를 때마다 깜박인다
    const first = born ? ' data-new' : '';
    born = false;
    // 쌓아서 올리기까지 적었으면 둘을 잇는 ‘분야’를 권한다(ui/field.js)
    const both = typeof field !== 'undefined' && !from && fieldSaid(text) ? `<p class="ask-field"><span>쌓기와 글쓰기를 이어서 하려면 분야로 시작하세요. 질문을 하나씩 파고, 쌓은 답으로 글을 씁니다</span>${op('분야로 시작', 'field')}</p>` : '';
    return `<div class="ask-plan" role="group" aria-label="이렇게 진행합니다"${first}><h2>이렇게 진행합니다</h2>${both}` +
      line('일의 끝', Object.entries(askEnds).map(([k, name]) => chip(name, 'end', k, plan.end === k)).join('')) +
      long + (plan.long ? wayFields(line) : '') +
      `<ol class="ask-steps" aria-label="차례">${plan.steps.map(step).join('')}</ol>${facts}<button type="button" class="ask-open" data-action="ask-op" data-value="fold" aria-expanded="${fold}" aria-controls="ask-fold">${fold ? '접기' : '세부 바꾸기'}</button>` +
      `<div class="ask-fold" id="ask-fold"${fold ? '' : ' hidden'}>${talk}${brief}${course}${who}${shape}${post}${where}${when}${approve}${plan.long ? '' : lead}${wait}${way}</div>` +
      `<label class="ask-more" for="ask-more"><span>자세한 내용 <small>선택</small></span><textarea id="ask-more" rows="2" maxlength="2000" placeholder="예: 대상은 지역 소상공인, 분량은 한 쪽, 꼭 넣을 날짜와 장소">${h(pick.more || '')}</textarea></label>` +
      (plan.note ? `<p class="ask-note">${plan.note}</p>` : '') + block +
      `<div class="ask-acts">${op('그만두기', 'drop')}${op(busy ? '맡기는 중' : '시작', 'start', '', 'primary', busy || plan.block ? ' disabled' : '')}</div></div>`;
  }
  // 긴 일: 추천한 협업 방식과 까닭, 요일·시각·회차. 추천을 먼저 눌러 두고 다른 방식도 고를 수 있다
  function wayFields(line) {
    const c = plan.course, w = c.ways[c.way];
    return line('협업 방식', Object.entries(c.ways).map(([k, x]) => chip(x.name + (k === c.best ? ' · 추천' : ''), 'way', k, c.way === k)).join('')) +
      `<p class="co-why"><b>${w.how}</b><span>${w.why}. 회차마다 비서 ${w.cost}명쯤 일합니다</span></p>`;
  }
  function courseFields(line) {
    const c = plan.course, counts = [...new Set([4, 8, 12, 24, c.turns])].sort((a, b) => a - b);
    return line('요일', [1, 2, 3, 4, 5, 6, 0].map((d) => chip(askWeek[d], 'day', d, c.repeat.days.includes(d))).join('') + `<input id="ask-time" type="time" aria-label="시각" value="${c.repeat.time}">`) +
      line('모두', counts.map((n) => chip(n + '회', 'turns', n, c.turns === n)).join('')) +
      line('1회차', chip('지금 바로', 'first', 'now', c.first === 'now') + chip('정한 요일부터', 'first', 'slot', c.first === 'slot'));
  }
  // 맡겨 본 적이 있으면 그 말을 앞에 두고 예시는 셋으로 줄인다
  function examples() {
    if (from) return `<p class="ask-eg"><span>이렇게 이어 보세요</span>${follow.map((s, i) => op(s, 'follow', i, 'ask-chip')).join('')}</p>`;
    const mine = askAgain(typeof state === 'undefined' ? [] : state?.jobs);
    return (mine.length ? `<p class="ask-eg"><span>지난번처럼</span>${mine.map((s, i) => op(h(s), 'again', i, 'ask-chip')).join('')}</p>` : '') +
      `<p class="ask-eg"><span>이렇게 적어 보세요</span>${samples.slice(0, mine.length ? 3 : 5).map((s, i) => op(s, 'sample', i, 'ask-chip')).join('')}</p>`;
  }
  function box() {
    return `<section class="ask" aria-label="한마디로 맡기기">${from ? `<p class="ask-from"><span>이어 갈 글</span><b>${h(from.title)}</b><small>${h(from.label)}</small>${op('떼기', 'from-off', '', 'flat')}</p>` : ''}<form id="ask"><label for="ask-text">무엇을 맡길까요</label>` +
      `<div class="ask-row"><textarea id="ask-text" name="text" rows="1" maxlength="500" autocomplete="off" enterkeyhint="go" placeholder="${from ? '예: 표 하나로 바꿔 줘' : '예: 토요일 강연 안내문 써 줘'}">${h(text)}</textarea>` +
      `<button class="primary">${plan ? '다시 짜기' : '맡기기'}</button></div></form>` +
      `<p class="ask-bad" role="alert">${h(bad)}</p>` +
      (said ? `<p class="ask-said" role="status"><span>${h(said.text)}</span><a class="inline-link" href="${said.to[0]}">${said.to[1]}</a></p>` : '') + (plan ? card() : examples()) + `</section>`;
  }
  // 다시 그려도 적던 자리와 커서를 지킨다
  function keep() {
    const el = document.activeElement;
    if (!['ask-text', 'ask-more', 'ask-at', 'ask-time', 'rs-find'].includes(el?.id)) return null;
    const at = [el.selectionStart, el.selectionEnd], id = el.id;
    return () => {
      const now = document.querySelector('#' + id);
      if (!now?.focus) return;
      now.focus({ preventScroll: true });
      try { now.setSelectionRange(at[0], at[1]); } catch {}
    };
  }
  // 자세한 내용은 적는 대로 계획에 담는다(다시 그리지 않는다)
  const input = (el) => {
    if (el?.id === 'ask-text') {
      text = el.value;
      // 적는 만큼 칸이 늘어난다(칸 크기를 저절로 맞추지 못하는 브라우저)
      el.rows = Math.min(5, Math.max(1, Math.ceil([...text].length / 34)));
      said = null;
    }
    else if (el?.id === 'ask-more') { pick.more = el.value; if (plan) plan.more = [...el.value.trim()].slice(0, 2000).join(''); }
    else if (el?.id === 'ask-time') { pick.time = el.value; if (plan) draft(false); }
    else if (el?.id === 'ask-at') { pick.atText = el.value; if (plan) draft(false); }
  };
  function make(form) {
    text = String(new FormData(form).get('text') || '');
    pick = {};
    request = null;
    fold = false;
    said = null;
    born = true;
    draft();
    render();
  }
  async function start() {
    if (!plan || busy || plan.block) return;
    // 시각을 정하기로 했으면 앞으로 올 시각이어야 한다
    if (plan.kind === 'content' && plan.post && pick.when === 'at' && !(plan.at * 1000 > Date.now())) {
      bad = plan.at ? '지난 시각입니다. 앞으로 올 시각을 고르세요.' : '올릴 시각을 고르세요.';
      return render();
    }
    busy = true;
    render();
    try {
      request ??= crypto.randomUUID?.() || String(Date.now());
      const sent = askSend(plan, request), out = await api(sent.path, sent.body);
      if (!out) return;
      said = { text: askDone(plan), to: askSee[plan.kind] || ['#jobs', '업무함에서 보기'] };
      toast(said.text);
      fold = false;
      text = '';
      plan = null;
      pick = {};
      from = null;
      request = null;
      busy = false;
      render();
      await load();
    } catch (e) {
      bad = e.message;
    } finally {
      if (busy) { busy = false; render(); }
    }
  }
  async function click(btn) {
    const { value, id } = btn.dataset;
    if (value === 'field') return field.open(fieldName(text));
    if (value === 'start') return start();
    if (value === 'fold') { fold = !fold; return render(); }
    if (value === 'open') {
      fold = true;
      render();
      const at = '.ask-fold [aria-label="' + id + '"] button', el = document.querySelector?.(at + '[aria-pressed="true"]') || document.querySelector?.(at);
      el?.scrollIntoView?.({ block: 'nearest' });
      return el?.focus?.({ preventScroll: true });
    }
    // 이어 갈 글을 떼면 같은 말을 처음부터 하는 일로 다시 짠다
    if (value === 'from-off') { from = null; request = null; if (plan) draft(); return render(); }
    if (value === 'drop') { plan = null; pick = {}; bad = ''; request = null; fold = false; }
    else if (['sample', 'again', 'follow'].includes(value)) { text = { again: askAgain(state?.jobs), follow, sample: samples }[value][Number(id)] || ''; pick = {}; request = null; fold = false; said = null; born = true; draft(); }
    else if (plan) {
      // 끝을 바꾸면 나머지는 적은 말로 다시 가린다. 의논이나 결과 문서를 바꾸면 함께할 비서가 달라지므로 고른 비서를 푼다
      if (value === 'end') pick = { end: id, ...(typeof pick.long === 'boolean' ? { long: pick.long } : {}), ...(pick.more ? { more: pick.more } : {}) };
      else if (value === 'long') { pick.long = id === 'yes'; delete pick.who; }
      else if (value === 'way') pick.way = id;
      else if (value === 'day') { const d = Number(id), had = plan.course.repeat.days, next = had.includes(d) ? had.filter((x) => x !== d) : [...had, d]; if (next.length) pick.days = next; }
      else if (value === 'turns') pick.turns = Number(id);
      else if (value === 'first') pick.first = id;
      else if (value === 'talk') { pick.talk = id === 'yes'; pick.share = id === 'share'; delete pick.who; }
      else if (value === 'doc') { pick.doc = id !== 'no'; if (Object.hasOwn(askForms, id)) pick.form = id; delete pick.who; }
      else if (value === 'refine') pick.refine = id === 'yes';
      else if (value === 'wait') pick.wait = Number(id);
      else if (value === 'to') { const next = plan.to.includes(id) ? plan.to.filter((k) => k !== id) : [...plan.to, id]; if (next.length) pick.to = next; }
      else if (value === 'when') pick.when = id;
      else if (value === 'approve') pick.approve = id;
      else if (value === 'post') pick.post = id === 'yes';
      else if (value === 'who') pick.who = plan.who.includes(id) ? plan.who.filter((k) => k !== id) : [...plan.who, id];
      request = null;
      const before = plan;
      draft();
      // 한 명도 남지 않게는 못 뺀다(보통 일과 쌓기는 메인이 고르게 된다)
      if (!plan) { plan = before; pick.who = before.who; }
    }
    render();
  }
  // 다른 화면의 제안을 한마디 창에 채운다(ui/course.js). 예) ask.fill('매주 지원사업 소식을 쌓아 줘', { end: 'pile', long: true })
  function fill(words, set = {}) { text = words; pick = { ...set }; request = null; fold = false; said = null; born = true; draft(); }
  // 어느 화면에서든 한마디 창으로: 메뉴의 ‘맡기기’와 긴 일의 제안이 쓴다
  // set.from이 있으면 그 글에 이어서 맡긴다. 할 말(words)이 없으면 글만 붙여 두고 적기를 기다린다
  function open(words, set) {
    if (set) { const { from: base = null, ...rest } = set; from = base; set = rest; }
    if (words) fill(words, set);
    else if (from) { text = ''; plan = null; pick = {}; bad = ''; request = null; fold = false; said = null; }
    history.replaceState(null, '', location.pathname + '#office');
    switchBoard('office');
    const el = document.querySelector('#ask-text');
    el?.scrollIntoView?.({ block: 'center' });
    el?.focus?.({ preventScroll: true });
  }
  function reset() { text = ''; plan = null; pick = {}; bad = ''; busy = false; request = null; content = undefined; fold = false; said = null; from = null; }
  return { box, keep, input, make, click, reset, ready, fill, open };
})();
