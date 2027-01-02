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
      checked:false, value:'', innerHTML:'', outerHTML:'', focus(){}, scrollIntoView(){}, open:false,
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

test('듀엣 호출이 거절되면 까닭을 쉬운 말로 보이고, 해제하지 않고 새 열쇠만 넣을 수 있다',async()=>{
  const f=fixture();
  Object.assign(f.overview.claude,{connected:true,last_outcome:'http_401',pending:0,failed:1,accepted:3});
  await f.click('toggle');
  assert.match(f.html(),/Claude가 열쇠나 주소를 거절했습니다/);
  assert.match(f.html(),/Claude 열쇠를 넣으면 밀린 일로 한 번 다시 부릅니다/);
  assert.match(f.html(),/data-auto="connect"[^>]*>Claude 열쇠 넣기/);
  assert.doesNotMatch(f.html(),/http_401/);
  const card=f.hub.duetControls({ready:true,connected:true,last_outcome:'http_404'});
  assert.match(card,/Claude가 열쇠나 주소를 거절했습니다/);
  assert.match(card,/Claude 열쇠 넣기/);
  await f.click('connect');
  assert.match(f.modal.innerHTML,/듀엣 Claude 열쇠 넣기/);
  const ok=fixture();
  Object.assign(ok.overview.claude,{connected:true,last_outcome:'accepted'});
  await ok.click('toggle');
  assert.doesNotMatch(ok.html(),/class="primary"[^>]*data-auto="connect"/,'잘 되고 있으면 진한 단추로 권하지 않는다');
});

test('자동 보고는 직접 허용한 설정을 저장한 뒤에만 적용한다',async()=>{
  const f=fixture();
  await f.click('toggle');
  await f.click('settings');
  assert.match(f.modal.innerHTML,/이음이 대신 보고[\s\S]{0,40}자동 취합 보고/);
  // 스위치마다 '켜면 어떻게 되는지' 한 줄.
  for(const k of ['enabled','compile','documents','escalate','manage','ask_hand','auto_finalize'])
    assert.match(f.modal.innerHTML,new RegExp('<small>켜면 [^<]+</small></span>\\s*<input type="checkbox" class="od-switch" role="switch" id="au-'+k+'"'),k);
  assert.match(f.modal.innerHTML,/<select id="au-job_maker"><option value="agent" selected>다른 비서 \(자동 추천\)/);
  // 자주 바꾸는 것부터: 켜고 끄는 항목 → 담당 → 늦을 때 보고 순서로 묶고, 긴 설명은 접어 둔다. 저장 단추는 아래에 붙어 있다.
  assert.match(f.modal.innerHTML,/class="au-view od"[\s\S]*<h3>비서가 스스로 일하기<\/h3>[\s\S]*<h3>결과물 담당<\/h3>[\s\S]*<h3>보고가 늦을 때<\/h3>[\s\S]*class="au-actions au-foot od-foot"/);
  assert.match(f.modal.innerHTML,/<details class="fold od-more">/);
  assert.match(f.modal.innerHTML,/<select id="au-debate_maker"><option value="pickle" selected>피클이 직접/);
  assert.doesNotMatch(f.modal.innerHTML,/id="au-auto_finalize" checked/);
  // 늦은 일 챙기기는 값을 모르는 서버에서도 켜진 것으로 보인다.
  assert.match(f.modal.innerHTML,/늦은 일을 이음이 챙기기[\s\S]*id="au-manage" checked/);
  assert.match(f.modal.innerHTML,/피클이 1시간 안에 나누지 않은 업무도 대신 맡깁니다/);
  // 물음 넘기기도 값을 모르는 서버에서 켜진 것으로 보이고, 저장할 때 함께 보낸다.
  assert.match(f.modal.innerHTML,/물음에 답이 없으면 넘기기[\s\S]*id="au-ask_hand" checked/);
  for(const k of ['enabled','documents','escalate','manage','ask_hand','auto_finalize']) f.node('#au-'+k).checked=true;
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
    policy:{enabled:true,compile:true,documents:true,escalate:true,auto_finalize:true,delay:60,job_maker:'dots',debate_maker:'pickle',manage:true,ask_hand:true,crew:3},
  });
  // 결과물 담당: 업무함은 다른 비서, 의논방은 피클이 기본값. 저장하면 요약 줄에 나온다.
  assert.match(f.html(),/결과물 담당 · 업무함 닷츠 · 의논방 피클이 직접/);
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

// 듀엣 Claude 열쇠 넣기: 칸 하나 → 저장 → 밀린 일로 다시 부르고 그 결과를 같은 창에서 본다
const fakeKey=()=>['sk','ant','oat01','k'.repeat(24)].join('-');
const fireUrl='https://api.anthropic.com/v1/claude_code/routines/trig_example_test/fire';
async function keyRoom(claude={},reply={}) {
  const f=fixture(), timers=[], sent=[], base=f.ctx.api;
  Object.assign(f.overview.claude,{connected:true,last_outcome:'http_401',failed:1},claude);
  Object.assign(f,{timers,sent,reply,probe:{}});
  f.ctx.setTimeout=(fn,ms)=>timers.push({fn,ms});
  f.ctx.clearTimeout=()=>{};
  f.ctx.navigator={userAgent:'Windows'};
  f.ctx.api=async(path,body)=>{
    if(path==='automation'){
      f.calls.push({path,...body});
      if(f.probeError) throw Object.assign(Error(f.probeError),{status:409});
      return {ready:true,enabled:true,test:f.test===undefined?{status:'accepted'}:f.test};
    }
    if(body.action==='claude'&&(body.op==='connect'||body.op==='status')){
      const {token,url,...safe}=body;
      f.calls.push(safe);
      if(body.op==='connect') sent.push({token,url});
      if(f.saveError) throw Object.assign(Error(f.saveError.text),{status:f.saveError.status});
      return {ok:true,ready:true,connected:true,accepted:0,failed:0,pending:0,last_attempt:null,...f.reply};
    }
    return base(path,body);
  };
  await f.click('toggle');
  await f.click('connect');
  f.save=async(value=fakeKey())=>{ f.node('#au-token').value=value; await f.click('savekey'); };
  f.wait=async()=>{ const next=timers.splice(0); for(const t of next) await t.fn(); };
  f.shown=()=>f.dialog();
  return f;
}

test('듀엣 새 열쇠 · 칸 하나만 묻고, 루틴 지침을 바꾸라거나 처음 연결 순서를 되풀이하지 않는다',async()=>{
  const f=await keyRoom();
  const html=f.modal.innerHTML;
  assert.match(html,/듀엣 Claude 열쇠 넣기/);
  assert.equal((html.match(/<input/g)||[]).length-(/<details[\s\S]*id="au-url"[\s\S]*<\/details>/.test(html)?1:0),1,'펼쳐 있는 칸은 하나');
  assert.match(html,/<input type="password" id="au-token"/);
  assert.match(html,/https:\/\/claude\.ai\/code\/routines/);
  assert.match(html,/지침은 그대로/);
  assert.match(html,/Claude 사용량을 씁니다\(1시간에 12번까지\)/);
  assert.match(html,/data-auto="savekey"[^>]*>저장하기/);
  assert.doesNotMatch(html,/조회 시험 문구|업무 처리 문구|au-approved|\/bridge|컴퓨터로 주소/);
});

test('듀엣 새 열쇠 · 밀린 일이 있어도 열쇠를 저장할 수 있고, 듀엣이 왔다는 말은 서버 기록이 온 뒤에만 한다',async()=>{
  const f=await keyRoom({pending:1},{run:{outcome:'ok',detail:'루틴 호출 접수 · 1건'},accepted:1,last_outcome:'accepted',last_attempt:500});
  const box=f.node('#'+/id="(au-view-\d+)"/.exec(f.modal.innerHTML)[1]);
  let locked;
  f.node('#au-key-now').focus=()=>{locked=box.inert;};
  await f.save();
  assert.equal(locked,false,'잠금을 푼 뒤에 결과로 초점을 옮긴다');
  assert.deepEqual(f.calls.at(-1),{action:'claude',op:'connect',confirm:true});
  assert.deepEqual(f.sent,[{token:fakeKey(),url:undefined}]);
  assert.match(f.shown(),/밀린 일로 다시 불렀습니다/);
  assert.match(f.shown(),/기다립니다/);
  assert.doesNotMatch(f.shown(),/왔습니다|시험 신호 보내기/);
  assert.equal(f.modal.open,true,'같은 창에서 결과를 본다');
  assert.equal(f.timers.length,1);
  await f.wait();
  assert.deepEqual(f.calls.at(-1),{action:'claude',op:'status'});
  assert.doesNotMatch(f.shown(),/왔습니다/);
  f.reply.last_matched_check=560;
  await f.wait();
  assert.match(f.shown(),/듀엣이 왔습니다 · 560/);
  assert.equal(f.timers.length,0,'왔으면 더 묻지 않는다');
});

test('듀엣 새 열쇠 · 창을 닫으면 확인을 멈추고, 오래 안 오면 볼 곳을 말한다',async()=>{
  const f=await keyRoom({},{run:{outcome:'ok',detail:'접수'},last_outcome:'accepted',last_attempt:500});
  await f.save();
  for(let i=0;i<80&&f.timers.length;i++) await f.wait();
  assert.equal(f.timers.length,0,'끝없이 묻지 않는다');
  assert.match(f.shown(),/아직 들어온 기록이 없습니다/);
  assert.match(f.shown(),/claude\.ai\/code\/routines/);
  const g=await keyRoom({},{run:{outcome:'ok',detail:'접수'},last_outcome:'accepted',last_attempt:500});
  await g.save();
  g.modal.close();
  const n=g.calls.length;
  await g.wait();
  assert.equal(g.calls.length,n);
  assert.equal(g.timers.length,0);
});

test('듀엣 새 열쇠 · 밀린 일이 없을 때만 시험 신호 단추가 나온다',async()=>{
  const f=await keyRoom();
  await f.save();
  assert.match(f.shown(),/저장했습니다/);
  assert.match(f.shown(),/아직 불러 보지 않았습니다/);
  assert.match(f.shown(),/data-auto="testkey"[^>]*>시험 신호 보내기/);
  assert.equal(f.calls.some(c=>c.path),false,'누르기 전에는 보내지 않는다');
  Object.assign(f.reply,{last_outcome:'accepted',last_attempt:700});
  await f.click('testkey');
  assert.deepEqual(f.calls.find(c=>c.path),{path:'automation',action:'route_probe',role:'duet',route:'tracking',send:true});
  assert.match(f.shown(),/시험 신호를 보냈습니다/);
  assert.doesNotMatch(f.shown(),/data-auto="testkey"/);
  // 밀린 일이 있는데 지금 부르지 못한 때는 시험 신호가 아니라 까닭과 ‘다시 부르기’
  const g=await keyRoom({},{run:{outcome:'skipped',detail:'협업실이 일시정지 중이라 부르지 않았습니다.'},pending:1});
  await g.save();
  assert.match(g.shown(),/저장했습니다/);
  assert.match(g.shown(),/일시정지 중/);
  assert.doesNotMatch(g.shown(),/시험 신호 보내기/);
  // 보내지 못했으면 서버가 말한 까닭을 그대로
  const e=await keyRoom();
  await e.save();
  e.probeError='처리할 요청이나 진행 중인 시험이 있습니다. 종료 후 시험하세요.';
  await e.click('testkey');
  assert.match(e.diags.at(-1),/처리할 요청이나 진행 중인 시험/);
});

test('듀엣 새 열쇠 · 저장한 열쇠를 다시 보여 주지 않는다. 잘못 붙이면 보내지 않고, 거절되면 다시 넣게 한다',async()=>{
  const f=await keyRoom();
  const calls=f.calls.length;
  await f.save('안녕하세요');
  assert.equal(f.calls.length,calls);
  assert.match(f.node('#au-token-error').textContent,/sk-ant-oat01-/);
  // 명령어째 붙여도 열쇠만 뽑는다. 요청 전에 칸을 비운다
  let atSend;
  const api=f.ctx.api;
  f.ctx.api=(...a)=>{ atSend??=f.node('#au-token').value; return api(...a); };
  Object.assign(f.reply,{run:{outcome:'error',detail:'토큰 거부(401)'},last_outcome:'http_401',failed:1});
  await f.save('-H "Authorization: Bearer '+fakeKey()+'"');
  assert.equal(atSend,'');
  assert.equal(f.sent[0].token,fakeKey());
  assert.match(f.shown(),/새 열쇠도 거절됐습니다/);
  assert.match(f.shown(),/id="au-token"/);
  assert.doesNotMatch(f.shown(),/왔습니다|시험 신호/);
  assert.ok(![f.html(),f.modal.innerHTML,f.shown(),...f.diags].join('').includes(fakeKey()));
  f.saveError={status:undefined,text:'비공개 연결 정보'};
  await f.save();
  assert.match(f.diags.at(-1),/저장했는지 확인하지 못했습니다/);
  assert.ok(!f.diags.join('').includes('비공개 연결 정보'));
  assert.equal(f.node('#au-token').value,'');
});

test('듀엣 새 열쇠 · 루틴이 없어졌으면(404) 주소 칸도 보이고, 등록이 지워졌으면 처음 연결 창을 연다',async()=>{
  const f=await keyRoom({last_outcome:'http_404'});
  assert.match(f.modal.innerHTML,/id="au-url"/);
  assert.doesNotMatch(f.modal.innerHTML,/<details/);
  await f.save();
  assert.equal(f.sent.length,0,'주소가 비었으면 보내지 않는다');
  assert.match(f.node('#au-url-error').textContent,/주소/);
  f.node('#au-url').value=fireUrl;
  await f.save();
  assert.deepEqual(f.sent,[{token:fakeKey(),url:fireUrl}]);
  // 서버에 등록이 없으면 주소 칸을 펼쳐 까닭과 함께 보인다
  const g=await keyRoom();
  g.saveError={status:409,text:'부르는 주소가 저장돼 있지 않습니다. 주소도 함께 넣으세요.'};
  await g.save();
  assert.match(g.shown(),/id="au-url"/);
  assert.doesNotMatch(g.shown(),/<details/);
  assert.match(g.shown(),/주소도 함께 넣으세요/);
  const none=await keyRoom({connected:false,last_outcome:undefined,failed:0});
  assert.match(none.modal.innerHTML,/듀엣 호출 연결/);
});

test('듀엣 새 열쇠 · 휴대폰에서는 컴퓨터로 주소 보내기를 두고, 보내는 글에 열쇠를 넣지 않는다',async()=>{
  const f=fixture(), shared=[];
  Object.assign(f.overview.claude,{connected:true,last_outcome:'http_401'});
  f.ctx.navigator={userAgent:'Android Mobile',share:x=>{shared.push(x);return Promise.resolve();}};
  f.ctx.handheld=()=>true;
  await f.click('toggle');
  await f.click('connect');
  assert.match(f.modal.innerHTML,/data-auto="sharekey"[^>]*>컴퓨터로 주소 보내기/);
  f.node('#au-token').value=fakeKey();
  await f.click('sharekey');
  assert.equal(shared[0].url,'https://example.test/room#operations','컴퓨터에서는 띠의 ‘Claude 열쇠 넣기’가 맨 위에 보인다');
  assert.ok(!JSON.stringify(shared).includes('sk-ant'));
  assert.equal(f.modal.open,true);
});

test('듀엣 새 열쇠 · 거절된 듀엣의 ‘고치기’는 새 열쇠 창을 바로 연다',async()=>{
  const f=fixture();
  Object.assign(f.overview.claude,{connected:true,last_outcome:'http_403'});
  await f.hub.openDuet();
  assert.match(f.modal.innerHTML,/듀엣 Claude 열쇠 넣기/);
  const ok=fixture();
  Object.assign(ok.overview.claude,{connected:true,last_outcome:'accepted'});
  await ok.hub.openDuet();
  assert.equal(ok.modal.open,false);
});

test('듀엣 새 열쇠 · 시험 신호는 서버가 보냈다고 할 때만 보냈다고 말한다',async()=>{
  // 서버가 부르지 않고 끝난 때(예: 앱이 듀엣을 맡고 있음)는 전달 기록이 없다
  for(const test of [null,{started:1,status:null}]) {
    const f=await keyRoom();
    await f.save();
    f.test=test;
    await f.click('testkey');
    assert.doesNotMatch(f.shown(),/시험 신호를 보냈습니다|기다립니다/,JSON.stringify(test));
    assert.match(f.diags.at(-1),/시험 신호를 보내지 못했습니다/);
  }
  // 30초 간격 때문에 아직이면 밀린 일이 아니라 시험 신호라고 말하고, 다시 부를 수 있게 한다
  const g=await keyRoom();
  await g.save();
  g.test={status:'queued'};
  g.reply.pending=1;
  await g.click('testkey');
  assert.match(g.shown(),/시험 신호는 아직 못 보냈습니다/);
  assert.doesNotMatch(g.shown(),/밀린 일|기다립니다/);
  assert.match(g.shown(),/data-auto="callkey"[^>]*>다시 부르기/);
});

test('듀엣 새 열쇠 · 이미 부른 일이 남아 있으면 ‘밀린 일이 없습니다’라며 보낼 수 없는 시험 신호를 권하지 않는다',async()=>{
  const f=await keyRoom({},{run:{outcome:'skipped',detail:'부를 듀엣 차례가 없습니다. 이미 부른 건은 다시 부르지 않습니다.'}});
  await f.save();
  assert.match(f.shown(),/저장했습니다/);
  assert.match(f.shown(),/이미 부른 건은 다시 부르지 않습니다/);
  assert.doesNotMatch(f.shown(),/밀린 일이 없습니다|시험 신호 보내기|왔습니다/);
});

test('듀엣 새 열쇠 · 일시정지 중에는 눌러도 안 되는 단추 대신 까닭을 말한다',async()=>{
  const f=await keyRoom();
  f.ctx.pauseState=()=>({until:null});
  await f.save();
  assert.match(f.shown(),/일시정지 중/);
  assert.doesNotMatch(f.shown(),/시험 신호 보내기/);
  const g=await keyRoom({},{run:{outcome:'skipped',detail:'협업실이 일시정지 중이라 부르지 않았습니다. 다시 시작하면 밀린 일로 부릅니다.'},pending:1});
  g.ctx.pauseState=()=>({until:null});
  await g.save();
  assert.match(g.shown(),/다시 시작하면/);
  assert.doesNotMatch(g.shown(),/다시 부르기/);
});

test('듀엣 새 열쇠 · 접어 둔 주소 칸이 틀리면 펼쳐서 까닭을 보인다',async()=>{
  const f=await keyRoom(), fold={open:false};
  Object.assign(f.node('#au-url'),{value:'https://claude.ai/code/routines',closest:s=>s==='details'?fold:null});
  await f.save();
  assert.equal(f.sent.length,0);
  assert.match(f.node('#au-url-error').textContent,/주소를 확인하세요/);
  assert.equal(fold.open,true);
});

test('듀엣 호출 자리로 데려갈 때 접힌 상자를 펼친다',async()=>{
  const f=fixture(), outer={open:false,parentElement:{closest:()=>null}}, inner={open:false,parentElement:{closest:()=>outer}};
  Object.assign(f.overview.claude,{connected:true,last_outcome:'accepted'});
  f.node('#au-duet').closest=()=>inner;
  await f.hub.openDuet();
  assert.deepEqual([inner.open,outer.open],[true,true]);
});
