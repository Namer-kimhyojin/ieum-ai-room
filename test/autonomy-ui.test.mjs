import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync('ui/autonomy.js','utf8');
const result = x=>JSON.parse(JSON.stringify(x));
const roles = ['pickle','duet','muse','dots'];
function fixture(role='owner') {
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {
      checked:false, value:'', innerHTML:'', outerHTML:'', focus(){}, open:false,
      close(){this.open=false;}, setAttribute() {},
    });
    return nodes.get(id);
  }
  const modal = node('#modal');
  const item = {scope:'job',id:9,title:'검토 <script>',status:'보고 등록',compiled:true,reported:true,documents:true,reason:'<보류>'};
  const detail = {...item,text:'<본문>',log:[
    {role:'duet',stage:'accepted',at:100,via:'oauth'},
    {role:'owner',stage:'reported',at:200,via:'system'},
  ]};
  const overview = {
    policy:{enabled:true,compile:true,documents:true,escalate:true,auto_finalize:false,delay:30},
    metrics:{
      roles:roles.map(role=>({role,assigned:2,accepted:1,submitted:1,average_seconds:61,
        expected:null,scheduled:null,spoken:1,debates:2,files:5,received:4})),
      jobs:{automatic:11,ready:6,reported:5,closed:3,interventions:1,unattended:null},
      recovery:{recovered:7,attempted:9},
    },
    claude:{ready:true,connected:false,pending:0,accepted:0,failed:0,last_attempt:null},
    dots:{active:1},items:[item],
    cycles:[{via:'manual',at:3,ready:2,compiled:0,finalized:0,failed:0}],
  };
  const calls=[],diags=[],downloads=[];
  const f={overview,detail,calls,diags,downloads,node,modal};
  const ctx={
    role,DEMO:false,mode:'automation',state:{compose_workspace:'workspace'},
    document:{hidden:false},modal, URL, location:new URL('https://example.test/room'),
    PROMPTS:JSON.parse(readFileSync('ui/prompts.json','utf8')),
    labels:roles,names:{pickle:'피클',duet:'듀엣',muse:'뮤즈',dots:'닷츠',owner:'관리자'},
    isOwner:()=>ctx.role==='owner',
    icon:()=>'',avatar:()=>'', time:String,
    $:node,h:v=>String(v).replaceAll('<','&lt;').replaceAll('>','&gt;'),
    action:(label,op,sym,cls,extra)=>`<button class="${cls}" data-action="${op}" ${extra}>${label}</button>`,
    error:m=>diags.push(m),toast:m=>diags.push(m),
    dialog(title,html){modal.innerHTML=title+html;modal.open=true;},
    async api(path,body) {
      assert.equal(path,'autonomy');
      const {token,url,...safe}=body;
      // Never retain credentials in the fixture or print them on test failure.
      calls.push(result(safe));
      if(token || url) f.sentCredentials=!!token&&!!url;
      if(f.fail) throw Error('비공개 연결 정보');
      if(f.hold) await new Promise(resolve=>f.release=resolve);
      if(body.action==='overview') return structuredClone(overview);
      if(body.action==='detail') return structuredClone(detail);
      if(body.action==='policy') overview.policy = result(body.policy);
      if(body.action==='run') return {ok:false,ready:3,compiled:2,finalized:1,failed:1};
      if(body.action==='claude') overview.claude.connected=body.op==='connect';
      return {ok:true};
    },
    async downloadAutonomy(...args){downloads.push(args);},
  };
  const hub=runInContext(source+'\nautonomy',createContext(ctx));
  Object.assign(f,{hub,ctx,html:()=>node('#au-panel').outerHTML,
    click:(auto,extra={})=>hub.click({dataset:{auto,...extra}}),
    dialog:()=>[...nodes.entries()].filter(([k])=>k.startsWith('#au-view-')).at(-1)?.[1]?.innerHTML || modal.innerHTML,
  });
  hub.panel();
  return f;
}

test('소유자가 펼칠 때만 현황을 조회하고 서버 기록과 실제 앱 실행을 구분한다',async()=>{
  const f=fixture();
  await f.hub.enter();
  assert.deepEqual(f.calls,[]);
  await f.click('toggle');
  assert.deepEqual(f.calls,[{action:'overview'}]);
  assert.match(f.html(),/최근 서버 예약 기록 없음/);
  assert.match(f.html(),/호출 미연결/);
  assert.match(f.html(),/7 \/ 9/);
  assert.match(f.html(),/— \/ —/);
  assert.match(f.html(),/검토 &lt;script&gt;/);
  assert.doesNotMatch(f.html(),/<script>|<보류>|null|undefined/);
  f.overview.cycles.push({via:'scheduled',at:55,ready:1,compiled:2,failed:0,finalized:0});
  await f.hub.enter();
  assert.match(f.html(),/최근 서버 예약 · 55/);
  f.ctx.document.hidden=true;
  await f.hub.enter();
  assert.equal(f.calls.length,2);
  f.ctx.document.hidden=false;
  await f.click('toggle');
  await f.hub.enter();
  assert.equal(f.calls.length,2);
});

test('듀엣 호출이 거절되면 까닭을 쉬운 말로 보이고, 해제하지 않고 토큰만 다시 넣을 수 있다',async()=>{
  const f=fixture();
  Object.assign(f.overview.claude,{connected:true,last_outcome:'http_401',pending:0,failed:1,accepted:3});
  await f.click('toggle');
  assert.match(f.html(),/토큰이나 주소가 거절됐습니다/);
  assert.match(f.html(),/새 토큰을 넣으면 밀린 차례를 한 번 다시 부릅니다/);
  assert.match(f.html(),/data-auto="connect"[^>]*>토큰 다시 넣기/);
  assert.doesNotMatch(f.html(),/http_401/);
  const card=f.hub.duetControls({ready:true,connected:true,last_outcome:'http_404'});
  assert.match(card,/토큰이나 주소가 거절됐습니다/);
  assert.match(card,/토큰 다시 넣기/);
  await f.click('connect');
  assert.match(f.dialog(),/API Token/);
  const ok=fixture();
  Object.assign(ok.overview.claude,{connected:true,last_outcome:'accepted'});
  await ok.click('toggle');
  assert.doesNotMatch(ok.html(),/토큰 다시 넣기/);
});

test('자동 보고는 직접 허용한 설정을 저장한 뒤에만 적용한다',async()=>{
  const f=fixture();
  await f.click('toggle');
  await f.click('settings');
  assert.match(f.modal.innerHTML,/이음이 대신 보고[\s\S]{0,40}자동 취합 보고/);
  // 스위치마다 '켜면 어떻게 되는지' 한 줄.
  for(const k of ['enabled','compile','documents','escalate','auto_finalize'])
    assert.match(f.modal.innerHTML,new RegExp('<small>켜면 [^<]+</small></span>\\s*<input type="checkbox" class="od-switch" role="switch" id="au-'+k+'"'),k);
  assert.match(f.modal.innerHTML,/<select id="au-job_maker"><option value="agent" selected>다른 비서 \(자동 추천\)/);
  // 자주 바꾸는 것부터: 켜고 끄는 항목 → 담당 → 늦을 때 보고 순서로 묶고, 긴 설명은 접어 둔다. 저장 단추는 아래에 붙어 있다.
  assert.match(f.modal.innerHTML,/class="au-view od"[\s\S]*<h3>비서가 스스로 일하기<\/h3>[\s\S]*<h3>결과물 담당<\/h3>[\s\S]*<h3>보고가 늦을 때<\/h3>[\s\S]*class="au-actions au-foot od-foot"/);
  assert.match(f.modal.innerHTML,/<details class="fold od-more">/);
  assert.match(f.modal.innerHTML,/<select id="au-debate_maker"><option value="pickle" selected>피클이 직접/);
  assert.doesNotMatch(f.modal.innerHTML,/id="au-auto_finalize" checked/);
  for(const k of ['enabled','documents','escalate','auto_finalize']) f.node('#au-'+k).checked=true;
  f.node('#au-delay').value='30';
  await f.click('save');
  assert.match(f.diags.at(-1),/결과 모으기/);
  f.node('#au-compile').checked=true;
  f.node('#au-delay').value='5';
  await f.click('save');
  assert.equal(f.calls.length,1);
  f.node('#au-delay').value='60';
  f.node('#au-job_maker').value='dots';
  await f.click('save');
  assert.deepEqual(f.calls[1],{
    action:'policy',confirm:true,
    policy:{enabled:true,compile:true,documents:true,escalate:true,auto_finalize:true,delay:60,job_maker:'dots',debate_maker:'pickle'},
  });
  // 결과물 담당: 업무함은 다른 비서, 토론방은 피클이 기본값. 저장하면 요약 줄에 나온다.
  assert.match(f.html(),/결과물 담당 · 업무함 닷츠 · 토론방 피클이 직접/);
  assert.match(f.html(),/이음 자동 취합 보고 · 60분/);
  assert.equal(f.modal.open,false);
  assert.equal(f.calls.at(-1).action,'overview');
});

test('명시적으로 점검을 시작한 경우만 한 번 실행하고 일부 실패를 보여 준다',async()=>{
  const f=fixture();
  await f.click('toggle');
  await f.click('start');
  await f.click('run');
  assert.equal(f.calls.length,1);
  f.hold=true;
  const pending=f.click('start');
  await f.click('start');
  assert.equal(f.calls.length,2);
  f.hold=false;
  f.release();
  await pending;
  assert.match(f.html(),/일부 처리 실패/);
  assert.match(f.html(),/보고 기다림 3 · 모은 결과 2 · 대신 올린 보고 1 · 실패 1/);
  assert.deepEqual(f.calls.map(x=>x.action),['overview','run','overview']);
});

test('듀엣 호출은 연결 동의와 공식 호스트를 확인하고 민감한 값을 표시하거나 재전송하지 않는다',async()=>{
  const f=fixture();
  await f.click('toggle');
  await f.click('connect');
  assert.match(f.modal.innerHTML,/유료 추가 사용/);
  assert.match(f.modal.innerHTML,/type="password"/);
  assert.match(f.modal.innerHTML,/https:\/\/claude\.ai\/code\/routines/);
  assert.match(f.modal.innerHTML,/조회 시험 문구 복사/);
  assert.match(f.modal.innerHTML,/https:\/\/example\.test\/bridge/);
  await f.click('enable');
  assert.equal(f.calls.length,1);
  const url=f.node('#au-url'),token=f.node('#au-token'),approval=f.node('#au-approved');
  const address='https://api.anthropic.com/v1/claude_code/routines/trig_example_test/fire';
  const fake=['sk','ant','oat01','x'.repeat(20)].join('-');
  const set=(path)=>{url.value=path;token.value=fake;approval.checked=true;};
  set(address.replace('anthropic.com','anthropic.com.example.test'));
  await f.click('enable');
  assert.equal(f.calls.length,1);
  assert.ok(url.value.endsWith('/fire'));
  assert.equal(token.value, fake);
  assert.match(f.node('#au-url-error').textContent, /Fire URL/);
  set(address);
  f.fail=true;
  await f.click('enable');
  assert.equal(f.sentCredentials,true);
  assert.equal(url.value+token.value,'');
  assert.equal(approval.checked,false);
  assert.ok(!f.diags.join('').includes('비공개 연결 정보'));
  assert.ok(![f.html(),f.modal.innerHTML,...f.diags].join('').includes(fake));
  assert.equal(f.calls.length,2);
  f.fail=false;
  set(address);
  await f.click('enable');
  assert.match(f.html(),/듀엣 호출 해제/);
  assert.match(f.modal.innerHTML,/듀엣 호출 확인/);
  assert.match(f.modal.innerHTML,/업무 처리 문구 복사/);
  assert.deepEqual(f.calls.slice(-2).map(c => c.action), ['claude', 'overview']);
  f.modal.close();
  await f.click('disconnect');
  assert.match(f.modal.innerHTML,/class="sec-danger"[^>]*data-auto="disable"|data-auto="disable"[^>]*class="sec-danger"/,'끊는 단추는 빨강');
  assert.equal(f.calls.at(-1).action,'overview');
  await f.click('disable');
  assert.deepEqual(f.calls.at(-2),{action:'claude',op:'disconnect',confirm:true});
});

test('업무별 보고서는 작성 주체를 표시하고 현재 보고서의 지원 형식만 받는다',async()=>{
  const f=fixture();
  f.ctx.mode='jobs';
  assert.match(f.hub.item('job',9),/data-auto="detail"/);
  assert.equal(f.hub.item('job',0),'');
  await f.click('detail',{scope:'job',id:'9'});
  assert.deepEqual(f.calls,[{action:'detail',scope:'job',id:9}]);
  assert.match(f.dialog(),/듀엣 · 접수/);
  assert.match(f.dialog(),/이음 자동 취합 · 보고 등록/);
  assert.match(f.dialog(),/&lt;본문&gt;/);
  assert.doesNotMatch(f.dialog(),/<본문>/);
  for(const format of ['hwpx','docx','pptx','xlsx','pdf','png','exe']) await f.click('download',{format});
  assert.equal(f.downloads.length,6);
  assert.ok(f.downloads.every(([scope,id])=>scope==='job'&&id===9));
  f.modal.close();
  await f.click('download',{format:'docx'});
  assert.equal(f.downloads.length,6);
  f.ctx.mode='debate';
  f.detail.scope='debate';
  f.detail.documents=false;
  await f.click('detail',{scope:'debate',id:9});
  assert.doesNotMatch(f.dialog(),/data-format=/);
  await f.click('download',{format:'docx'});
  assert.equal(f.downloads.length,6);
});

test('비서·체험판에는 제어가 없고 이전 화면의 응답은 새 계정에 노출되지 않는다',async()=>{
  for(const who of [...roles,'owner']) {
    const f=fixture(who);
    f.ctx.DEMO=who==='owner';
    assert.equal(f.hub.panel(),'');
    assert.equal(f.hub.item('debate',9),'');
    await f.click('toggle');
    await f.click('detail',{scope:'job',id:9});
    await f.click('enable');
    assert.deepEqual(f.calls,[]);
  }
  const f=fixture();
  f.hold=true;
  const old=f.click('toggle');
  f.hub.reset();
  f.ctx.state.compose_workspace='new';
  f.hub.panel();
  f.release();
  await old;
  assert.doesNotMatch(f.hub.panel(),/검토|접수 0/);
});

test('서버 실행 기록 머리글 · 직접 점검만 있어도 ‘아직 없음’이라고 하지 않는다',async()=>{
  const f=fixture();
  f.ctx.mode='operations';
  await f.hub.enter();
  assert.match(f.html(),/이음이 살핀 때 · 마지막 3</);
  assert.match(f.html(),/서버 점검 · 직접 점검/);
  // 내가 ‘지금 점검’을 누른 기록도 섞이므로 ‘스스로’ 살폈다고 하지 않는다
  assert.doesNotMatch(f.html(),/이음[^<]*스스로 살핀/);
  f.overview.cycles=[];
  await f.hub.enter();
  assert.match(f.html(),/이음이 살핀 때 · 아직 없음</);
  assert.match(f.html(),/아직 서버 실행 기록이 없습니다/);
});

// 단추 흉내. 화면을 새로 그리면 같은 모양의 다른 단추로 바뀐다
const button=(dataset,more={})=>({id:'',tagName:'BUTTON',dataset,isConnected:true,hits:0,parentElement:{dataset:{}},
  getAttribute:()=>null,closest:()=>null,focus(){this.hits++;},...more});
test('운영 설정 창을 닫으면 · 창을 연 단추로 돌아가고, 그 단추가 새로 그려졌으면 같은 단추를 찾는다',async()=>{
  const f=fixture();
  f.ctx.mode='operations';
  runInContext(readFileSync('ui/easy.js','utf8'),f.ctx);
  const closers=[], other=button({action:'opsrefresh'}), head=button({action:'opssettings'}), chip=button({action:'opssettings',part:'mode'});
  f.modal.addEventListener=(type,fn)=>closers.push(fn);
  let shown=[other,head,chip];
  const body={contains:x=>shown.includes(x),querySelectorAll:()=>shown};
  f.ctx.document.body=body;
  const close=()=>{f.modal.close();f.ctx.document.activeElement=body;closers.splice(0).forEach(fn=>fn());};
  f.ctx.document.activeElement=head;
  await f.hub.openSettings();
  close();
  assert.equal(head.hits,1);
  // 창을 여는 사이 새로 그려진 단추
  f.ctx.document.activeElement=chip;
  const opening=f.hub.openSettings('mode');
  const again=button({action:'opssettings',part:'mode'});
  shown=[other,button({action:'opssettings'}),again];
  chip.isConnected=false;
  await opening;
  close();
  assert.deepEqual([chip.hits,again.hits,shown[1].hits,other.hits],[0,1,0,0]);
  // 다른 창(지금 점검)도 같다. 이미 다른 곳으로 옮겨 간 초점은 건드리지 않는다
  const run=button({action:'autonomy',auto:'run'}); shown.push(run);
  await f.hub.click(run);
  assert.match(f.modal.innerHTML,/지금 점검할까요/);
  close();
  assert.equal(run.hits,1);
  await f.hub.click(run);
  f.modal.close(); f.ctx.document.activeElement=other; closers.splice(0).forEach(fn=>fn());
  assert.equal(run.hits,1);
});

test('서버 실행 기록을 저절로 새로 그려도 키보드로 보던 자리에 그대로 있다',async()=>{
  const f=fixture();
  f.ctx.mode='operations';
  runInContext(readFileSync('ui/easy.js','utf8'),f.ctx);
  await f.hub.enter();
  const panel=f.node('#au-panel'), make=()=>({...button({}),tagName:'SUMMARY',parentElement:{dataset:{panel:'au-server-log'}}});
  const before=make(); let now=before;
  Object.assign(panel,{contains:x=>x===now,querySelectorAll:()=>[now]});
  Object.defineProperty(panel,'outerHTML',{configurable:true,get:()=>'',set(){now=make();}});
  f.ctx.document.activeElement=before;
  f.hub.redraw();
  assert.notEqual(now,before);
  assert.equal(now.hits,1);
});

test('협업 운영 활동 기록은 담당별 기록·서버 실행 기록을 접어 두고 보고서는 업무 행 버튼·보고 등록 필터로 찾는다',async()=>{
  const f=fixture();
  f.ctx.mode='operations';
  f.ctx.location.hash='#operations-activity';
  let refreshed=0;
  f.ctx.automationCenter={autorunLog:()=>[{at:5,role:'duet',outcome:'error',detail:'HTTP 401 <x>'}],refresh:async()=>{refreshed++;}};
  f.ctx.liveHub={modeControls:()=>'<div id="lh-mode-box">MODE</div>',refresh:async()=>{refreshed++;}};
  f.overview.cycles.push({via:'scheduled',at:4,ready:0,compiled:0,finalized:0,failed:1});
  f.hub.panel();
  // 펼치기 없이 협업 운영에서 바로 불러온다(머리줄 정책 요약·운영 설정·보고 등록 필터가 함께 쓴다).
  await f.hub.enter();
  assert.deepEqual(f.calls,[{action:'overview'}]);
  const html=f.html();
  assert.match(html,/<details class="fold au-fold" data-panel="au-metrics" id="au-metrics" >[\s\S]*담당별 기록/);
  assert.match(html,/data-panel="au-server-log"[\s\S]*서버 실행 기록/);
  assert.doesNotMatch(html,/업무·토론별 보고서|data-auto="filter"|data-auto="settings"|data-auto="run"|자동 점검 사용/);
  // 접힌 머리글의 마지막 시각은 펼친 목록의 맨 위 기록과 같다.
  assert.match(html,/이음이 살핀 때 · 마지막 5</);
  // 서버 점검(cycle)과 서버 자동 실행(autorun_log)을 시간순 한 목록으로.
  assert.match(html,/듀엣 자동 실행<\/b>\s*<span class="au-warn">오류 · HTTP 401 &lt;x&gt;[\s\S]*서버 점검 · 서버 예약[\s\S]*실패 1[\s\S]*서버 점검 · 직접 점검/);
  assert.deepEqual(result(f.hub.reportOf('job',9)),{reported:true,compiled:true});
  assert.equal(f.hub.reportOf('debate',9),null);
  assert.match(f.hub.item('job',9),/진행·보고서/);
  assert.deepEqual(result(f.hub.policy()),f.overview.policy);
  // 운영 설정 대화상자: 자율 협업(주 스위치는 듀엣 스위치와 별개)이 먼저, 화면 새로 고치는 빠르기(운영 모드)는 맨 아래에 접어 둔다.
  await f.hub.openSettings();
  assert.match(f.modal.innerHTML,/^운영 설정[\s\S]*자율 협업 사용[\s\S]*자율 협업[^<]*서버 자동 실행[^<]*둘 다 켜[\s\S]*결과물 담당[\s\S]*보고가 늦을 때[\s\S]*<details class="fold od-mode" ?>[\s\S]*MODE/);
  assert.deepEqual(f.calls.map(c=>c.action),['overview','overview']);
  f.modal.close();
  // 활동 기록의 '일반 모드 · 20초마다' 글을 눌러 열면 그 부분을 펼쳐 준다.
  await f.hub.openSettings('mode');
  assert.match(f.modal.innerHTML,/<details class="fold od-mode" open>/);
  f.modal.close();
  // '지금 점검' 1개: 펼치기 없이 실행하고 최근 요청(누락·전달 점검 결과)도 다시 읽는다.
  await f.click('run');
  assert.match(f.modal.innerHTML,/지금 점검할까요/);
  await f.click('start');
  assert.ok(f.calls.some(c=>c.action==='run'));
  assert.ok(refreshed>=2);
  assert.ok(f.diags.some(d=>/일부 처리 실패/.test(d)));
});
