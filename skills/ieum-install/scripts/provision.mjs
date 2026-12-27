// The Sites-enabled agent supplies its native tool bindings. No REST API token or model API is used.
// This module uses no imports so it can also run in a host's isolated tool orchestration cell.
// update: 'check' reports what an update would change and publishes nothing.
// update: 'apply' publishes this release to the existing Site after the owner approved that report (approvedCommit).
export async function provision({tools, skillDir, sitesDir='/workspace/sites', progress=()=>{}, pause, workflowPath=null, resumeId=null,
  update=null, approvedCommit=null, replaceSource=false, retryFailed=false}) {
  const need=(ok,msg)=>{if(!ok)throw Error(msg)};
  need([null,'check','apply'].includes(update),'Unknown update step');
  const wait=pause || (ms=>new Promise(resolve=>setTimeout(resolve,ms)));
  const names=['list_sites','get_site','create_site','create_source_repository_write_credential',
    'save_version_and_deploy_private','list_site_versions','get_deployment_status'];
  const method = op => tools['mcp__codex_apps__sites_'+op] || tools['sites_'+op];
  const supportsCombined=!!method('save_version_and_deploy_private');
  if(!supportsCombined) names.splice(4,1,'save_site_version','deploy_private_site_version');
  for(const op of names) need(typeof method(op)==='function','Missing Sites permission or tool: '+op);
  need(typeof tools.exec_command==='function'&&typeof tools.write_stdin==='function','Code execution tools required');
  const unwrap=r=>{
    need(!r?.isError,'Sites request rejected. Check the last stage before retrying.');
    if(r?.structuredContent)return r.structuredContent;
    if(r?.content?.[0]?.text) return JSON.parse(r.content[0].text);
    return r;
  };
  const call=async(op,args)=>{
    progress({stage:op});
    let result;
    // The name itself was refused: someone has it, or this host wants another shape.
    const taken=r=>/slug|address|subdomain|name/i.test(r)&&/taken|already|exists|in use|used by|occupied|unavailable|not[ _-]?available|isn.?t available|unique|conflict|duplicate|invalid|reserved|not allowed|short|length|characters|format|pattern/i.test(r)
      &&!/quota|permission|forbidden|unauthori[sz]ed|billing/i.test(r);
    const fail=(msg,detail)=>{throw Object.assign(Error(msg),{taken:taken(String(detail))})};
    let raw='';
    try {const r=await method(op)(args); raw=r?.isError?JSON.stringify(r):''; result=unwrap(r)}
    catch(e){fail('Sites request incomplete: '+op+'. Recheck this account before resuming.',raw+(e?.message||''))}
    if(!result||result.error||result.error_code) fail('Unable to finish Sites operation '+op+'. Inspect the existing project before retrying.',JSON.stringify(result||''));
    return result;
  };
  const rootPath=path=>typeof path==='string'&&path.startsWith('/')&&!/[\r\n\0]/.test(path)&&!path.split('/').includes('..');
  need(rootPath(skillDir)&&rootPath(sitesDir)&&(!workflowPath||rootPath(workflowPath)),'Absolute installation paths required');
  const q=s=>"'"+String(s).replaceAll("'","'\\''")+"'";
  const script=skillDir+'/scripts/install.py';
  const run=async(args,projectDir,secret,helper=false)=>{
    const command=args.map(q).join(' ');
    let r=await tools.exec_command({cmd:command,...(projectDir?{workdir:projectDir}:{}),
      tty:!!secret,yield_time_ms:secret?1000:15000,max_output_tokens:2000});
    let output=r.output||'';
    if(secret) {
      const marker=helper?'Ready for Site workflow JSON on stdin':'Ready for private Site input';
      for(let i=0;i<8&&r.session_id&&!output.includes(marker);i++){
        r=await tools.write_stdin({session_id:r.session_id,chars:'',yield_time_ms:1000});
        output+=r.output||'';
      }
      need(r.session_id&&output.includes(marker),'No hidden input. Credential was not sent.');
      r=await tools.write_stdin({session_id:r.session_id,chars:JSON.stringify(secret)+'\n',yield_time_ms:4000});
      output=r.output||'';
    }
    while(r.session_id){
      r=await tools.write_stdin({session_id:r.session_id,chars:'',yield_time_ms:8000});
      output+=r.output||'';
    }
    need(r.exit_code===0,secret?'Private source synchronization failed. Reuse the Site.':'Installer '+args[2]+' failed. '+output.slice(-240));
    const lines=output.trim().split(/\r?\n/);
    try{return JSON.parse(lines[lines.length-1])}catch{throw Error('No verified installer result for '+args[2])}
  };
  const kind='ieum-personal/v1',title='이음 · 내 AI 협업실';
  // One word, such as ieum or haru. Older installations keep ieum-personal-<12 hex>.
  const slug=/^(?:ieum(?:-personal-[0-9a-f]{12}|-[a-z]{2,10}[0-9]{3})?|[a-z]{2,10}(?:[0-9]{2})?)$/;
  const marked=s=>s.description?.includes('['+kind+']')&&slug.test(s.slug);
  const pages=async()=>{
    const all=[],cursors=new Set();
    let cursor;
    do{
      const page=await call('list_sites',{role:'owner',limit:50,...(cursor?{cursor}:{})});
      need(Array.isArray(page.items),'Could not check existing Sites');
      all.push(...page.items);
      cursor=page.cursor;
      need(!cursor||!cursors.has(cursor),'Incomplete Site list');
      cursors.add(cursor);
    }while(cursor);
    return all;
  };
  const owned=await pages();
  const matches=owned.filter(s=>marked(s)&&(!resumeId||s.id===resumeId));
  need(matches.length<=1,'Multiple personal installations found. Select the intended owner Site first.');
  let site=matches[0], created=false, credential, info=null;
  if(!site){
    need(!update,'Installed personal Site not found in the selected account');
    need(!resumeId,'The requested personal Site was not found in the selected account');
    need(!owned.find(s=>s.title===title||s.description?.includes('['+kind+']')||/^ieum(?:-personal-[0-9a-f]{12}|-[a-z]{2,10}[0-9]{3})?$/.test(s.slug)),
         'A similar owner Site already exists. Verify the existing installation first.');
    const description='['+kind+'] 피클·듀엣·뮤즈·닷츠·제미나이·그록을 연결하는 독립된 개인 협업실';
    const check=await run(['python3',script,'preflight']);
    need(check.kind===kind&&check.title===title&&check.slugs?.length&&check.slugs.every(x=>slug.test(x)),'Unexpected installation profile');
    // A short address can already belong to someone else. Only that answer moves on to the next name, and only
    // after the owner's list shows that no Site was created by the rejected request.
    for(const [i,name] of check.slugs.entries()){
      try{
        site=await call('create_site',{title,description,slug:name,creation_intent:'user_requested'});
      }catch(e){
        need(e.taken&&i<check.slugs.length-1&&!(await pages()).some(s=>marked(s)||s.title===title),e.message);
        continue;
      }
      need(site.id&&site.slug===name,'Confirm the new owner Site before retrying');
      break;
    }
    progress({stage:'registered',project_id:site.id,slug:site.slug});
    created=true;
    credential=site.source_repository_credential;
  }
  const project_id=site.id;
  need(/^appgprj_[A-Za-z0-9_-]{12,100}$/.test(project_id),'Invalid project');
  const get=async(mcp=false)=>call('get_site',{project_id,include_mcp_connection:mcp});
  const verify=s=>{
    need(s.id===project_id && marked(s) && s.slug===site.slug,'Site identity mismatch');
    need(!s.current_user_role||s.current_user_role==='owner','Use an owner account');
    need(!['suspended','deleting'].includes(s.status),'Site unavailable');
    need(!s.hosting_provider||s.hosting_provider==='cloudflare','This template requires a Worker host with D1 and R2');
    const policy=s.access_policy,mode=s.access_mode??policy?.access_mode;
    const users=policy?.allowed_users||[], ids=policy?.allowed_account_user_ids||[];
    const soleOwner=users.length===1&&users[0].role==='owner'&&s.current_user_role==='owner'&&
      ids.length===1&&!!ids[0]&&ids[0]===users[0].account_user_id;
    need((mode==null||mode==='custom'||mode==='private'||mode==='owner_only') &&
      (soleOwner||(!ids.length&&!users.length))&&!policy?.allowed_groups?.length&&!policy?.allowed_tenant_group_ids?.length &&
      !policy?.allowed_workspace_group_ids?.length&&!policy?.allowed_editors?.length&&!policy?.external_visitor_count,'Owner-only Site required. Existing sharing has not been changed.');
  };
  let current=await get();
  verify(current);
  let base=(current.current_live_url||current.expected_url||site.expected_url||'').replace(/\/$/,'');
  const checkBase=()=>need(base.startsWith('https://'+site.slug+'.')&&/^https:\/\/[a-z0-9.-]+\.chatgpt(?:-team)?\.site$/.test(base),'Wait for the generated HTTPS Site address');
  if(base)checkBase();
  // ChatGPT의 자체 연결(플러그인). 설치 화면까지만 띄우고 Install·Connect는 사용자가 누른다.
  // 연결 문제로 끝난 설치를 실패로 만들지 않는다. 결과는 connection으로 알린다.
  const find=re=>tools[Object.keys(tools).find(k=>re.test(k)&&typeof tools[k]==='function')];
  const connect=async plugin=>{
    const board=find(/(^|_)ieum_board$/);
    if(board){
      try{if(unwrap(await board({}))?.room===base+'/room')return 'verified'}catch{/* 다른 협업실이거나 아직 연결 전 */}
    }
    if(!plugin)return 'pending';
    const suggest=find(/(^|_)suggest_plugins$/);
    if(!suggest)return 'manual';
    try{
      const r=await suggest({plugin_ids:[plugin]});
      if(r?.isError)return 'manual';
      return /already installed/i.test(JSON.stringify(r)??'')?'installed':'offered';
    }catch{return 'manual'}
  };
  const finish=async(mode,deploy)=>{
    let live=await get(true);
    verify(live);
    // 게시 직후에는 플러그인이 조금 늦게 생긴다.
    for(let i=0;i<8&&!(live.mcp_connection?.mcp_url&&live.mcp_connection.plugin_id);i++){
      progress({stage:'waiting_plugin',project_id});
      await wait(3000);
      live=await get(true);
      verify(live);
    }
    const url=(deploy?.url||live.current_live_url||'').replace(/\/$/,'');
    need(url===base,'Published origin does not match the registered installation');
    const mcp=live.mcp_connection;
    need(!mcp?.mcp_url||mcp.mcp_url===base+'/mcp','Confirm the private MCP endpoint on this Site. No new Site created.');
    let schema=false;
    if(method('read_database_overview')){
      try{
        const db=await call('read_database_overview',{project_id,binding_name:'DB'});
        const expected=['ieum_job','ieum_link','ieum_duet_oauth','ieum_muse_work',
          'ieum_monitor','ieum_file','ieum_upload','ieum_drive','ieum_onedrive','ieum_project','ieum_revision','ieum_event','ieum_approval','ieum_artifact','ieum_project_check','ieum_step_read','ieum_debate','ieum_debate_file','ieum_checkin',
          'ieum_attention','ieum_live','ieum_comment','ieum_file_read','ieum_guidance','ieum_dots_subscription','ieum_dots_delivery','ieum_automation_window',
          'ieum_progress','ieum_cycle','ieum_policy','ieum_auto_output','ieum_claude_wake','ieum_claude_delivery','ieum_rest_poll','ieum_rest_native',
          'ieum_connect_client','ieum_connect_grant','ieum_dots_cloud','ieum_plan_request','ieum_connect_pair',
          'ieum_connect_device','ieum_connect_command','ieum_connect_run','ieum_autorun','ieum_autorun_log',
          'ieum_deliverable','ieum_deliverable_upload','ieum_social','ieum_content_rule','ieum_content','ieum_post','ieum_post_image','ieum_post_target','ieum_route_test','ieum_manage'];
        schema=db.selected_binding_name==='DB'&&expected.every(t=>db.tables.includes(t));
      }catch{/* Some accounts restrict database inspection. Report this separately. */}
    }
    const connection=await connect(mcp?.plugin_id);
    progress({stage:'connect_'+connection,project_id});
    return {mode,project_id,connection,url,room:url+'/room',guide:url+'/guide',agents:url+'/room#agents',
      skill:url+'/skill.zip',mcp:mcp?.mcp_url||null,plugin_id:mcp?.plugin_id||null,schema_verified:schema,
      deployment_id:deploy?.id||null,version:live.latest_version_number,
      ...(info?{from:info.from,to:info.to,migrations:info.migrations}:{})};
  };
  const follow=async (d,addressOnly=false)=>{
    let deployment=d;
    need(deployment?.id && (!deployment.project_id || deployment.project_id===project_id),'No deployment ID. Recheck the existing Site.');
    progress({stage:'deploying',project_id,deployment_id:d.id});
    while(['pending','building','publishing'].includes(deployment.status)){
      await wait(4000);
      deployment=await call('get_deployment_status',{project_id,deployment_id:d.id});
      need(deployment.id===d.id && deployment.project_id===project_id,'Deployment identity mismatch');
    }
    need(deployment.status==='succeeded' && deployment.url,update
      ?'The update was not published. The previous version may still be live, but some database changes may be saved. Check the database before retrying.'
      :'Check the failed deployment on the existing Site');
    if(addressOnly){
      base=deployment.url.replace(/\/$/,'');
      checkBase();
      current=await get();
      verify(current);
      need(current.latest_version_number===1 && current.current_live_url?.replace(/\/$/,'')===base,'Recheck the first private version');
      return publish(false);
    }
    return finish(update?'updated':created?'installed':'resumed',deployment);
  };
  async function publish(addressOnly){
    // A one-word address may be used again for a later Site, so its folder also carries the project.
    const directory=sitesDir.replace(/\/$/,'')+'/'+site.slug+(site.slug.includes('-')?'':'-'+project_id.slice(-6))+(addressOnly?'-address':update?'-v'+info.to:'');
    const target=addressOnly?'pending':base;
    const previous=current;
    const argv=op=>['python3',script,op,'--directory',directory,'--origin',target,'--project-id',project_id];
    progress({stage:'preparing',project_id,directory});
    const build=await run(argv('prepare'));
    need(build.project_id===project_id&&build.origin===target&&rootPath(build.archive),'Invalid build result');
    progress({stage:addressOnly?'address_ready':'tested',passed:build.passed,project_id,worker_sha256:build.worker_sha256});
    if(!credential)credential=await call('create_source_repository_write_credential',{project_id});
    need(credential.remote_url && !credential.publish_on_push_accepted,'Reconcile any pending automatic publish first');
    const release=workflowPath&&!update&&!addressOnly&&!current.current_live_url
      ? await run(['node',workflowPath,'--project-id',project_id],directory,
          {credential,commands:[],archivePath:build.archive},true)
      : await run([...argv('push'),...(update?['--approved-commit',approvedCommit,...(replaceSource?['--replace-source']:[])]:[])],directory,credential);
    credential=null;
    need(release.project_id===project_id&&/^[a-f0-9]{40}$/.test(release.commit_sha),'Source push not verified');
    const payload={project_id,commit_sha:release.commit_sha,archive:release.archive||build.archive};
    progress({stage:'pushed',...payload});
    current=await get();
    verify(current);
    need(current.current_live_url===previous.current_live_url&&current.latest_version_number===previous.latest_version_number,'Site changed during preparation. Recheck before resuming.');
    if(supportsCombined)return follow(await call('save_version_and_deploy_private',payload),addressOnly);
    const saved=await call('save_site_version',payload);
    need(saved.project_id===project_id&&saved.id,'Saved version not confirmed');
    return follow(await call('deploy_private_site_version',{project_id,version_id:saved.id}),addressOnly);
  }
  if(update){
    need(current.current_live_url&&current.latest_version_number>0,'Finish the installation before updating');
    const latest=(await call('list_site_versions',{project_id,limit:1})).items?.[0];
    need(latest?.project_id===project_id,'Saved Site version unavailable');
    let deployment=null;
    if(latest.deployment_id){
      deployment=await call('get_deployment_status',{project_id,deployment_id:latest.deployment_id});
      need(deployment?.id===latest.deployment_id&&deployment.project_id===project_id,'Deployment identity mismatch');
    }
    const last_deployment=deployment?.status||null;
    credential=await call('create_source_repository_write_credential',{project_id});
    need(credential.remote_url && !credential.publish_on_push_accepted,'Reconcile any pending automatic publish first');
    info=await run(['python3',script,'inspect','--directory',sitesDir,'--origin',base,'--project-id',project_id],null,credential);
    need(info.project_id===project_id&&/^[a-f0-9]{40}$/.test(info.commit)&&info.from&&info.to&&Array.isArray(info.migrations),'Installed version not verified');
    credential=null;
    // The source can be ahead of the live version when an earlier update stopped halfway.
    const same=info.from===info.to;
    const running=['pending','building','publishing'].includes(last_deployment);
    const published=last_deployment==='succeeded'?(latest.commit_sha?latest.commit_sha===info.commit:null):false;
    if(update==='check')return {mode:running?'update-running':same&&published!==false?'current':'update-available',
      from:info.from,to:info.to,commit:info.commit,migrations:info.migrations,changed:info.changed,
      last_deployment,published,project_id,url:base,room:base+'/room'};
    need(approvedCommit,'Ask the owner to approve the checked update first');
    need(approvedCommit===info.commit,'The Site source changed after the check. Check the update again');
    if(running)return follow(deployment);
    need(last_deployment!=='failed'||retryFailed,'The last deployment failed and may have saved some database changes. Check the database before retrying.');
    if(same&&published)return finish('current');
    need(info.changed?.length===0||replaceSource,'The Site source was edited, or its edits are unknown. Ask the owner before replacing it.');
    return publish(false);
  }
  if(current.current_live_url && (current.mcp_connection || current.latest_version_number>2))return finish('existing');
  if(current.latest_version_number>0){
    const versions=await call('list_site_versions',{project_id,limit:current.latest_version_number===2?2:1});
    const existing=versions.items?.[0];
    need(existing?.project_id===project_id,'Saved Site version unavailable');
    const addressOnly=existing.archive_storage?.file_count===2 && current.latest_version_number===1;
    const secondStage=current.current_live_url && current.latest_version_number===2 &&
      versions.items?.[1]?.project_id===project_id && versions.items[1].archive_storage?.file_count===2;
    if(current.current_live_url&&!addressOnly&&!secondStage)return finish('existing');
    if(existing.deployment_id){
      const deployment=await call('get_deployment_status',{project_id,deployment_id:existing.deployment_id});
      need(deployment?.id===existing.deployment_id && deployment.project_id===project_id,'Deployment identity mismatch');
      if(deployment.status==='succeeded'&&secondStage)return finish('existing',deployment);
      if(deployment.status!=='failed')return follow(deployment,addressOnly);
      throw Error('A prior deployment failed. Inspect that version before retrying. No new Site created.');
    }
    need(!secondStage,'Check the saved unpublished version before deploying. No draft was published.');
    need(existing.archive_storage && method('deploy_private_site_version'),'Resume the saved version on this Site');
    return follow(await call('deploy_private_site_version',{project_id,version_id:existing.id}),addressOnly);
  }
  return publish(!base);
}
