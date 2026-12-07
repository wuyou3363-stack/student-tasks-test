/* Read-only completion projection. No session/password/token/storage access. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.ShunshiPhoneCompletionCore=api;
})(globalThis,function(){
  'use strict';
  const ORIGIN='https://admin.ss-english.com';
  const ALLOWED={GetPlanList:{method:'GET',keys:['ClassId','deptId','page','limit','StudentId','StuRoleId','IsHavePlan','searchVal']},GetMyHistoryTask:{method:'POST',keys:['UserId']},GetDayPlanById:{method:'POST',keys:['UserId','PlanId']}};
  const positive=v=>/^[1-9]\d*$/.test(String(v));
  function check(ok,code){if(!ok)throw Error(code);}
  function stable(x){return JSON.stringify(x&&typeof x==='object'?Array.isArray(x)?x.map(v=>JSON.parse(stable(v))):Object.fromEntries(Object.keys(x).sort().map(k=>[k,JSON.parse(stable(x[k]))])):x??null);}
  function validDate(d){const p=new Date(d+'T00:00:00Z');return /^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(+p)&&p.toISOString().slice(0,10)===d;}
  function dateOf(p){const d=String(p.DayTime||p.StartTime||'').slice(0,10);check(validDate(d),'PLAN_DATE_UNKNOWN');return d;}
  function binding(r){
    check(r&&positive(r.UserId)&&positive(r.ClassId)&&positive(r.DeptId)&&typeof r.TrueName==='string'&&r.TrueName.trim(),'STUDENT_BINDING_UNKNOWN');
    return {userId:String(r.UserId),classId:String(r.ClassId),deptId:String(r.DeptId),name:r.TrueName.trim()};
  }
  function sameStudent(a,b){return a.userId===b.userId&&a.classId===b.classId&&a.deptId===b.deptId&&a.name===b.name;}
  function makeClient(fetcher,origin){
    check(origin===ORIGIN,'OFFICIAL_SITE_REQUIRED');
    async function request(endpoint,params){
      const rule=ALLOWED[endpoint];check(rule&&stable(Object.keys(params).sort())===stable(rule.keys.slice().sort()),'READONLY_ENDPOINT_REQUIRED');
      for(const [k,v]of Object.entries(params))check(['StudentId','StuRoleId','searchVal'].includes(k)?v==='':positive(v),'QUERY_SCOPE_INVALID');
      if(endpoint==='GetPlanList')check(params.IsHavePlan==='1'&&Number(params.limit)<=55&&Number(params.page)<=100,'QUERY_SCOPE_INVALID');
      const body=new URLSearchParams(params),path='/Plan/DayPlan/'+endpoint,url=origin+path+(rule.method==='GET'?'?'+body:'');
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
      try{
        const response=await fetcher(url,{method:rule.method,credentials:'same-origin',redirect:'error',cache:'no-store',signal:controller.signal,headers:{'X-Requested-With':'XMLHttpRequest',...(rule.method==='POST'?{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8'}:{})},...(rule.method==='POST'?{body}:{})});
        check(response.ok,'HTTP_'+response.status);
        const actual=new URL(response.url||url);check(actual.origin===origin&&actual.pathname===path,'LOGIN_OR_REDIRECT');
        let value;try{value=await response.json();}catch{throw Error('LOGIN_OR_NON_JSON');}
        check(value&&typeof value==='object'&&!Array.isArray(value),'RESPONSE_UNKNOWN');return value;
      }finally{clearTimeout(timer);}
    }
    async function plans(b){
      const rows=[],seen=new Set();let total=null;
      for(let page=1;page<=100;page++){
        const r=await request('GetPlanList',{ClassId:b.classId,deptId:b.deptId,page:String(page),limit:'55',StudentId:'',StuRoleId:'',IsHavePlan:'1',searchVal:''});
        check(r.code!=null&&Number(r.code)===0&&Array.isArray(r.data)&&r.count!=null&&r.count!==''&&Number.isSafeInteger(Number(r.count))&&Number(r.count)>=0,'PLAN_LIST_UNKNOWN');
        check(total===null||total===Number(r.count),'SNAPSHOT_CHANGED');total=Number(r.count);
        for(const row of r.data){const bb=binding(row);check(bb.classId===b.classId&&bb.deptId===b.deptId&&!seen.has(bb.userId),'STUDENT_BINDING_MISMATCH');seen.add(bb.userId);rows.push(row);}
        check(rows.length<=total,'PLAN_LIST_UNKNOWN');
        if(rows.length===total)return rows;
        check(r.data.length,'PLAN_LIST_INCOMPLETE');
      }
      throw Error('PLAN_LIST_INCOMPLETE');
    }
    async function history(b){
      const r=await request('GetMyHistoryTask',{UserId:b.userId});check(r.state==='success'&&Array.isArray(r.data),'HISTORY_UNKNOWN');
      const seen=new Set();for(const p of r.data){check(positive(p.Id)&&!seen.has(String(p.Id)),'HISTORY_UNKNOWN');seen.add(String(p.Id));dateOf(p);if(p.UserId!=null)check(String(p.UserId)===b.userId,'STUDENT_BINDING_MISMATCH');}return r.data;
    }
    async function detail(b,p){const r=await request('GetDayPlanById',{UserId:b.userId,PlanId:String(p.Id)});check(r.state==='success'&&Array.isArray(r.data?.PlanList),'DETAIL_UNKNOWN');return r.data;}
    return {request,plans,history,detail};
  }
  function selectPlans(row,history,date,b){
    const selected=new Map();
    const add=p=>{
      if(!p||typeof p!=='object'||Array.isArray(p)||!positive(p.Id))return;
      if(!p.DayTime&&!p.StartTime)return;
      if(dateOf(p)!==date)return;
      for(const [k,v]of [['UserId',b.userId],['ClassId',b.classId],['DeptId',b.deptId]])if(p[k]!=null)check(String(p[k])===v,'STUDENT_BINDING_MISMATCH');
      const q={Id:String(p.Id),date,completed:p.CompleteCount??null,total:p.TotalCount??p.TotalPlanCount??null};
      const old=selected.get(q.Id);
      if(old)for(const k of ['completed','total'])if(old[k]!=null&&q[k]!=null)check(String(old[k])===String(q[k]),'SUMMARY_DISAGREES');
      selected.set(q.Id,{...old,...q,completed:q.completed??old?.completed??null,total:q.total??old?.total??null});
    };
    history.forEach(add);Object.values(row).forEach(add);
    return [...selected.values()].sort((a,b)=>Number(a.Id)-Number(b.Id));
  }
  function extract(detail,b,plan){
    const out=[];check(Array.isArray(detail.PlanList),'DETAIL_UNKNOWN');
    if(detail.UserId!=null)check(String(detail.UserId)===b.userId,'STUDENT_BINDING_MISMATCH');
    const deleted=x=>['1','true'].includes(String(x?.IsDelete));
    const array=(x,key)=>{check(Array.isArray(x?.[key]),'DETAIL_UNKNOWN');return x[key];};
    for(const a of detail.PlanList)for(const c of array(a,'ContentList'))for(const m of array(c,'PlanContentItemList'))for(const g of array(m,'PlanList'))for(const d of array(g,'DataInfo'))for(const i of array(d,'ItemList')){
      if([a,c,m,g,d,i].some(deleted))continue;
      check(positive(i.Id)&&String(i.MainPlanId)===String(plan.Id),'DETAIL_PLAN_MISMATCH');
      if(i.UserId!=null)check(String(i.UserId)===b.userId,'STUDENT_BINDING_MISMATCH');
      check([0,1,'0','1'].includes(i.IsComplete),'COMPLETION_UNKNOWN');
      const text=v=>typeof v==='string'?v.trim():'';
      const rawModule=text(g.ModuleName)||text(m.ItemName),version=text(g.VersionName);
      const module=rawModule==='单词'&&/词组|固定搭配/.test(version)?'词组':rawModule;
      const unit=text(i.UnitTitle),type=text(i.StudyTypeName),labelIssues=[];
      // Verified native listening post-test: it has a score target and no unit.
      // Keep the raw empty UnitTitle; the test name comes from StudyTypeName.
      const postTest=module==='专项训练'&&text(g.BookName)==='听力选择'&&Number(g.ModuleId)===10&&Number(i.ItemType)===13&&Number(i.ItemTypeId)===5&&type==='学后测试';
      if(!module)labelIssues.push('任务项目');if(!unit&&!postTest)labelIssues.push('单元名称');if(!type)labelIssues.push('学习类型');
      check(i.Target!=null&&i.Target!==''&&Number.isFinite(Number(i.Target))&&Number(i.Target)>0,'TASK_TARGET_UNKNOWN');
      const scalar=v=>v==null?null:typeof v==='string'?v.slice(0,240):['number','boolean'].includes(typeof v)?v:'['+typeof v+']';
      const rawLabels={ModuleName:scalar(g.ModuleName),ModuleItemName:scalar(m.ItemName),BookName:scalar(g.BookName),VersionName:scalar(g.VersionName),GroupStudyTypeName:scalar(g.StudyTypeName),DataItemName:scalar(d.ItemName),UnitTitle:scalar(i.UnitTitle),StudyTypeName:scalar(i.StudyTypeName),CategoryName:scalar(i.CategoryName),ModuleId:scalar(g.ModuleId),ItemType:scalar(i.ItemType),ItemTypeId:scalar(i.ItemTypeId),ItemName:scalar(i.ItemName),UnitName:scalar(i.UnitName)};
      out.push({id:String(i.Id),planId:String(plan.Id),module,rawModule,book:text(g.BookName),version,unit,unitId:String(i.UnitId??''),type,category:text(i.CategoryName),target:Number(i.Target),progress:i.Process==null?'未返回':String(i.Process),complete:String(i.IsComplete)==='1',contentId:String(c.ContentId??''),append:Number(a.AppendFlag)>0||!!c.AppendTitle,postTest,labelIssues,rawLabels});
    }
    check(out.length,'DETAIL_EMPTY');check(new Set(out.map(x=>x.id)).size===out.length,'DUPLICATE_TASK');
    const completed=out.filter(x=>x.complete).length;
    for(const [key,actual]of [['completed',completed],['total',out.length]])if(plan[key]!=null)check(plan[key]!==''&&Number.isSafeInteger(Number(plan[key]))&&Number(plan[key])===actual,'SUMMARY_DISAGREES');
    return out;
  }
  function shortBook(s){return String(s).replace(/[（(]\s*(?:19|20)\d{2}\s*[）)]/g,'').trim();}
  function format(name,all){
    const tasks=all.filter(x=>x.complete),unknown=all.filter(x=>x.labelIssues?.length).map(x=>x.id);
    if(unknown.length||!tasks.length)return {text:'',unknown};
    const rank={单词:0,词组:1,句子:2},books=new Map();
    for(const t of all){if(rank[t.module]===undefined||!t.book)continue;const label=shortBook(t.book);let x=books.get(label);if(!x){x={label,rank:rank[t.module],n:0};books.set(label,x);}x.rank=Math.min(x.rank,rank[t.module]);x.n++;}
    const main=[...books.values()].sort((a,b)=>a.rank-b.rank||b.n-a.n||a.label.localeCompare(b.label,'zh-CN'))[0]?.label||'';
    const grade=+(name.match(/^([1-9])[.．]/)?.[1]||0),units=new Map(),extras=new Map();
    function extra(t,label,unit){const suffix=label==='课文跟读'&&shortBook(t.book)!==main&&grade!==6?'（'+shortBook(t.book)+'）':'';const k=label+suffix;if(!extras.has(k))extras.set(k,{label,suffix,unit,keys:new Set(),sum:0});return extras.get(k);}
    for(const t of tasks){
      const articleKey=t.postTest?JSON.stringify(['listening-post-test',t.id]):JSON.stringify([t.book,t.version,t.unitId,t.unit]),challenge=/闯关/.test(t.category+' '+t.type);
      if(['单词','词组','句子'].includes(t.module)&&/^(跟读|记忆|翻译|听力|听写)$/.test(t.type)){
        const u=t.unit.replace(/^Unit\s*(\d+)/i,'U$1'),suffix=shortBook(t.book)!==main&&!(grade===6&&t.module==='句子')?' · '+shortBook(t.book):'',k=JSON.stringify([t.module,t.book,t.version,u]);
        if(!units.has(k))units.set(k,{unit:u+suffix,module:t.module,items:[]});
        const text=challenge?'完成'+t.module+t.type+'闯关':t.module+t.type+t.target+'个';units.get(k).items.push({text,order:/跟读/.test(t.type)?0:challenge?2:1});
      }else if(t.module==='同步课文'&&/跟读/.test(t.type))extra(t,'课文跟读','篇').keys.add(articleKey);
      else if(t.module==='课文背诵'||/课文背诵/.test(t.type))extra(t,'课文背诵','篇').keys.add(articleKey);
      else if(t.module==='智能阅读')extra(t,'智能阅读','篇').keys.add(articleKey);
      else if(t.module==='时文阅读')extra(t,'时文阅读','篇').keys.add(articleKey);
      else if(t.module==='音标'||t.type==='音标学习')extra(t,'音标学习','个').keys.add(articleKey);
      else if(t.module==='同步练习')extra(t,'同步练习','个').keys.add(JSON.stringify([articleKey,t.type]));
      else if(t.module==='语法'&&/智能学练/.test(t.type)){extra(t,'语法智能学练','个').sum+=t.target;}
      else if(t.module==='专项训练'&&['阅读理解','选词填空','完形填空','选句填空','听力选择'].includes(t.book))extra(t,t.book,'篇').keys.add(articleKey);
      else if(t.module==='阅读理解')extra(t,'阅读理解','篇').keys.add(articleKey);
      else unknown.push(t.id);
    }
    if(unknown.length)return {text:'',unknown};
    let text=name+'\n今日学习'+(main||'相关教材');
    for(const g of units.values())text+='\n'+g.unit+'\n'+g.items.sort((a,b)=>a.order-b.order).map(x=>x.text).join('\n');
    for(const x of extras.values())text+='\n完成'+x.label+(x.sum+x.keys.size)+x.unit+x.suffix;
    return {text:text+'\n继续加油[加油][加油][加油]',unknown};
  }
  function diagnostics(result){
    const unknown=new Set(result.unknown);
    return {type:'顺势完成情况字段核对',version:'2026-12-07-test3',student:result.name,date:result.date,completed:result.completed,total:result.total,queriedAt:result.finishedAt,
      problems:result.tasks.flatMap((t,n)=>unknown.has(t.id)?[{row:n+1,status:t.complete?'已完成':'未完成',missing:t.labelIssues?.length?t.labelIssues:['打卡分类待核对'],module:t.module||null,book:t.book||null,version:t.version||null,unit:t.unit||null,studyType:t.type||null,category:t.category||null,target:t.target,progress:t.progress,fields:t.rawLabels||null}]:[])};
  }
  async function readStudent({client,b,date,onProgress=()=>{}}){
    check(validDate(date),'DATE_INVALID');const startedAt=new Date().toISOString();
    onProgress('正在核对学生姓名和任务日期……');
    const beforeRows=await client.plans(b),row=beforeRows.find(x=>String(x.UserId)===b.userId);
    check(row&&sameStudent(binding(row),b),'STUDENT_BINDING_MISMATCH');
    const beforeHistory=await client.history(b),plans=selectPlans(row,beforeHistory,date,b);
    check(plans.length,'NO_CONFIRMED_PLAN');check(plans.length<=12,'TOO_MANY_PLANS');
    let tasks=[];const originals=[];
    for(let n=0;n<plans.length;n++){onProgress('正在读取任务明细 '+(n+1)+' / '+plans.length+'……');const detail=await client.detail(b,plans[n]);originals.push(stable(detail));tasks.push(...extract(detail,b,plans[n]));}
    check(new Set(tasks.map(x=>x.id)).size===tasks.length,'DUPLICATE_TASK');
    onProgress('正在再次核对，检查读取期间有无变动……');
    for(let n=0;n<plans.length;n++)check(stable(await client.detail(b,plans[n]))===originals[n],'SNAPSHOT_CHANGED');
    const afterHistory=await client.history(b),afterRows=await client.plans(b),afterRow=afterRows.find(x=>String(x.UserId)===b.userId);
    check(afterRow&&sameStudent(binding(afterRow),b),'STUDENT_BINDING_MISMATCH');
    check(stable(plans)===stable(selectPlans(afterRow,afterHistory,date,b)),'SNAPSHOT_CHANGED');
    const formatted=format(b.name,tasks);
    return {name:b.name,date,startedAt,finishedAt:new Date().toISOString(),tasks,completed:tasks.filter(t=>t.complete).length,total:tasks.length,planCount:plans.length,...formatted};
  }
  const errors={OFFICIAL_SITE_REQUIRED:'请先在 Safari 登录顺势每日任务页面，再点这个书签。',STUDENT_BINDING_UNKNOWN:'当前页面没有可确认的学生信息，请先在原页面搜索一名学生。',STUDENT_BINDING_MISMATCH:'学生身份与当前班级记录不一致，已停止。请返回原页面重新搜索。',NO_CONFIRMED_PLAN:'没有查到该日期可核对的任务记录，不能据此认定没有任务。请核对日期和原页面。',SNAPSHOT_CHANGED:'读取期间任务或完成状态发生变化。这次结果已丢弃，请稍后重新读取。',SUMMARY_DISAGREES:'官方汇总数量与明细不一致，已停止生成打卡文字。请先核对原页面。',COMPLETION_UNKNOWN:'发现无法识别的完成状态，已停止生成，避免误报。',TASK_LABEL_UNKNOWN:'任务名称或学习类型不完整，已停止生成，请核对原页面。'};
  function message(e){const code=e?.message||String(e);if(/HTTP_40[13]|LOGIN|redirect|Failed to fetch|Load failed/.test(code))return '登录已失效、页面跳转或网络请求被拦截。请返回顺势页面确认仍可查看明细，再重新打开助手。';if(/Abort/.test(code)||e?.name==='AbortError')return '读取超时，请确认手机网络后重试。';return errors[code]||'本次未能完成核对，请返回原页面检查。错误：'+code;}
  return {ORIGIN,positive,validDate,binding,sameStudent,makeClient,selectPlans,extract,format,diagnostics,readStudent,message,stable};
});

(function(){
  'use strict';
  const C=globalThis.ShunshiPhoneCompletionCore,KEY='__shunshiPhoneCompletionTest';
  if(location.origin!==C.ORIGIN){alert('请先打开顺势后台的每日任务页面，再点查询助手书签。');return;}
  if(globalThis[KEY]?.host?.isConnected){globalThis[KEY].focus();return;}
  const host=document.createElement('div');host.id='shunshi-phone-completion-test';
  host.style.cssText='all:initial;position:fixed;inset:0;z-index:2147483647;display:block;background:#f3f7f4;color:#203c31;';
  const shadow=host.attachShadow({mode:'open'}),oldViewport=document.querySelector('meta[name=viewport]'),viewport=oldViewport||document.createElement('meta'),oldContent=viewport.getAttribute('content');
  if(!oldViewport){viewport.name='viewport';document.head.append(viewport);}viewport.content='width=device-width,initial-scale=1';
  const oldOverflow=document.documentElement.style.overflow;document.documentElement.style.overflow='hidden';
  shadow.innerHTML=`<style>
  :host{all:initial}*{box-sizing:border-box}section{font:16px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;color:#203c31;background:#f3f7f4;height:100vh;height:100dvh;overflow:auto;-webkit-overflow-scrolling:touch;padding:0 14px calc(24px + env(safe-area-inset-bottom));text-align:left;letter-spacing:normal}header{position:sticky;top:0;z-index:2;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 0;background:#f3f7f4}h1{font-size:21px;margin:0}h2{font-size:20px;margin:0 0 10px}h3{font-size:17px;margin:0 0 8px}.badge{font-size:12px;color:#177f55}button,input,select,textarea{font:inherit}button{border:1px solid #bfd9c9;background:#fff;color:#17774e;padding:11px 14px;border-radius:12px;cursor:pointer;min-height:44px}button.primary{color:white;background:#168250;border-color:#168250;width:100%;font-weight:650}button:disabled{opacity:.45;cursor:default}button:focus-visible,input:focus,select:focus,textarea:focus{outline:2px solid #389b70;outline-offset:2px}.card{background:#fff;border:1px solid #deebe3;border-radius:18px;padding:18px;margin:0 0 14px;min-width:0}p{margin:8px 0}.muted{font-size:14px;color:#61766c}.note{background:#edf6ef;border-radius:12px;padding:12px;color:#36644e;white-space:pre-wrap}.error{background:#fff1e7;color:#824612}label{display:block;margin:12px 0 5px;font-weight:600}input,select,textarea{color:#203c31;background:white;width:100%;min-width:0;border:1px solid #bfd7c7;border-radius:10px;padding:12px}textarea{min-height:240px;line-height:1.65;resize:vertical}#status{white-space:pre-wrap;margin-top:12px;overflow-wrap:anywhere}.student{width:100%;text-align:left;margin-top:8px;display:block}.student[aria-pressed=true]{border-color:#168250;background:#eaf6ee}.row{padding:12px 0;border-top:1px solid #e7eee9;overflow-wrap:anywhere}.row b{font-size:16px}.raw{font-size:13px;color:#63756b}.ok{color:#138451}.pending{color:#9b6525}.summary{font-size:25px;font-weight:750;color:#157b50}details summary{cursor:pointer;padding:8px 0;font-weight:650}.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}.actions button{flex:1;min-width:125px}[hidden]{display:none!important}.done{background:#ecf7ef}.stamp{font-size:13px;color:#647a6e;overflow-wrap:anywhere}.wrap{max-width:700px;margin:auto}
  </style><section role="dialog" aria-modal="true" aria-label="手机完成情况查询测试版"><div class="wrap"><header><div><h1>完成情况查询</h1><span class="badge">手机测试版 · 先核对一名学生</span></div><button id="close">返回原页</button></header>
  <div class="card"><p>按顺势的实际完成状态读取。结果只留在当前页面，可先与原明细逐项核对。</p><p class="muted">这是所选日期任务的当前完成情况；不是“今天新增完成量”。</p></div>
  <div class="card"><h2>① 选择学生和日期</h2><p id="source" class="muted"></p><label for="search">查找当前表格中的学生</label><input id="search" placeholder="输入姓名" autocomplete="off"><div id="students"></div><button id="reload" style="margin-top:12px">重新识别当前表格</button><label for="date">任务日期</label><input id="date" type="date"><p id="selected" class="note"></p><button id="read" class="primary" disabled>读取这名学生的完成情况</button><div id="status" role="status" aria-live="polite"></div></div>
  <div id="result" hidden></div><p class="muted">本助手没有布置任务、删除任务或重置学习的功能。关闭后返回顺势原页面。</p></div></section>`;
  document.documentElement.append(host);
  const $=id=>shadow.getElementById(id);let candidates=[],selected=null,busy=false,closed=false,run=0;
  const today=new Date();$('date').value=[today.getFullYear(),String(today.getMonth()+1).padStart(2,'0'),String(today.getDate()).padStart(2,'0')].join('-');
  function close(){closed=true;run++;host.remove();if(oldViewport){if(oldContent===null)viewport.removeAttribute('content');else viewport.setAttribute('content',oldContent);}else viewport.remove();document.documentElement.style.overflow=oldOverflow;delete globalThis[KEY];}
  globalThis[KEY]={host,version:'2026-12-07-test3',focus:()=>shadow.querySelector('section').scrollTo(0,0)};$('close').onclick=close;
  function windows(){const out=[],seen=new Set();function visit(w,depth){try{if(depth>4||seen.has(w)||w.location.origin!==C.ORIGIN)return;seen.add(w);out.push(w);for(let n=0;n<w.frames.length;n++)visit(w.frames[n],depth+1);}catch{}}visit(window,0);return out;}
  function locate(){
    const found=new Map(),conflicts=new Set();
    for(const w of windows()){
      if(!w.location.pathname.startsWith('/Plan/DayPlan'))continue;
      const cache=w.layui?.table?.cache;if(!cache||typeof cache!=='object')continue;
      for(const rows of Object.values(cache)){if(!Array.isArray(rows))continue;for(const row of rows){try{const b=C.binding(row),key=b.classId+':'+b.deptId+':'+b.userId,old=found.get(key);if(old&&!C.sameStudent(old.b,b))conflicts.add(key);else found.set(key,{b,w});}catch{}}}
    }
    candidates=[...found].filter(([k])=>!conflicts.has(k)).map(([,v])=>v).sort((a,b)=>a.b.name.localeCompare(b.b.name,'zh-CN'));selected=null;
    $('source').textContent=candidates.length?'已识别当前顺势表格中的 '+candidates.length+' 名学生。找不到时，先返回原页搜索姓名，再点助手书签。':'尚未识别到学生。请返回顺势“每日任务”，搜索一名学生，等表格出现结果后再打开助手。';
    $('search').value='';$('result').hidden=true;$('status').textContent='';render();
  }
  function clearResult(){run++;$('result').hidden=true;$('result').replaceChildren();$('status').textContent='';}
  function render(){
    const q=$('search').value.trim(),list=candidates.filter(c=>c.b.name.includes(q));$('students').replaceChildren();
    for(const c of list){const btn=document.createElement('button');btn.className='student';btn.textContent=c.b.name;btn.disabled=busy;btn.setAttribute('aria-pressed',String(selected===c));btn.onclick=()=>{clearResult();selected=c;render();};$('students').append(btn);}
    $('selected').textContent=selected?'已选择：'+selected.b.name+'\n任务日期：'+$('date').value:'请点选学生姓名';$('read').disabled=busy||!selected||!C.validDate($('date').value);$('date').disabled=busy;$('search').disabled=busy;$('reload').disabled=busy;
  }
  $('search').oninput=render;$('date').onchange=()=>{clearResult();render();};$('reload').onclick=locate;
  function el(tag,text,cls){const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;}
  async function copy(text,button,area){try{await navigator.clipboard.writeText(text);button.textContent='已复制';}catch{area.focus();area.select();area.setSelectionRange(0,area.value.length);try{if(document.execCommand('copy'))button.textContent='已复制';else button.textContent='已选中，请长按复制';}catch{button.textContent='已选中，请长按复制';}}}
  function show(result){
    const root=$('result');root.replaceChildren();root.hidden=false;
    const card=el('div',null,'card');card.style.scrollMarginTop='100px';card.append(el('h2',result.name),el('p','任务日期：'+result.date),el('p','已完成 '+result.completed+' / '+result.total+' 项','summary'),el('p','核对时间：'+new Date(result.finishedAt).toLocaleString('zh-CN',{hour12:false})+' · '+result.planCount+' 份任务记录','stamp'));
    if(result.unknown.length){
      card.append(el('p','已读到 '+result.total+' 项任务，其中 '+result.unknown.length+' 项名称或分类需要核对。完成数量照常显示，打卡文字暂未生成。','note error'));
      const problem=el('details'),summary=el('summary','查看需要核对的 '+result.unknown.length+' 项任务');problem.open=true;problem.append(summary);
      const unknown=new Set(result.unknown);
      result.tasks.forEach((t,n)=>{if(!unknown.has(t.id))return;const row=el('div',null,'row');row.append(el('b','第 '+(n+1)+' 项 · '+(t.module||'项目名称未返回')+' · '+(t.complete?'已完成':'未完成')),el('p',[t.book,t.unit,t.type].filter(Boolean).join(' · ')||'名称信息未返回'),el('p',t.labelIssues?.length?'缺少：'+t.labelIssues.join('、'):'该类任务的打卡格式需要核对','pending'));problem.append(row);});
      card.append(problem);
      const debugText=JSON.stringify(C.diagnostics(result),null,2),debugDetails=el('details'),debugSummary=el('summary','核对信息（复制给我继续检查）'),area=el('textarea');area.readOnly=true;area.value=debugText;area.setAttribute('aria-label','任务字段核对信息');debugDetails.append(debugSummary,area);card.append(debugDetails);
      const btn=el('button','复制核对信息','primary');btn.style.marginTop='12px';btn.onclick=()=>{debugDetails.open=true;copy(debugText,btn,area);};card.append(btn,el('p','核对信息仅含姓名、日期和出错任务的名称字段，不含登录账号或令牌。','muted'));
    }
    else if(!result.completed)card.append(el('p','当前没有已完成任务，未生成打卡文字。','note'));
    else{
      card.append(el('h3','打卡文字预览（先核对后使用）'));
      const area=el('textarea');area.readOnly=true;area.value=result.text;area.setAttribute('aria-label','打卡文字预览');area.rows=Math.min(24,result.text.split('\n').length+1);card.append(area);
      const btn=el('button','复制已完成任务','primary');btn.style.marginTop='12px';btn.onclick=()=>copy(result.text,btn,area);card.append(btn);
    }
    root.append(card);
    for(const complete of [true,false]){
      const rows=result.tasks.filter(t=>t.complete===complete),box=el('div',null,'card'),details=el('details'),summary=el('summary',(complete?'已完成':'未完成')+'明细 · '+rows.length+' 项');details.open=true;details.append(summary);
      if(!rows.length)details.append(el('p','无','muted'));
      for(const t of rows){const row=el('div',null,'row');row.append(el('b',(t.module||'项目名称未返回')+' · '+(t.unit||(t.postTest?t.type:'单元名称未返回'))),el('div',[t.type||'学习类型未返回',t.category].filter(Boolean).join(' · ')),el('div',t.book+(t.version?' · '+t.version:''),'raw'),el('div',t.postTest?'当前得分 / 目标分数：'+t.progress+' / '+t.target+' 分':'原始进度 / 目标：'+t.progress+' / '+t.target+'（阅读、课文、闯关等目标可能是分数）','raw'),el('div',complete?'已完成':'未完成',complete?'ok':'pending'));if(t.postTest)row.append(el('div','学后测试不按单元划分','raw'));if(t.labelIssues?.length)row.append(el('div','缺少：'+t.labelIssues.join('、'),'pending'));if(t.append)row.append(el('div','系统标记：追加任务','raw'));details.append(row);}
      box.append(details);root.append(box);
    }
    card.scrollIntoView({block:'start'});
  }
  $('read').onclick=async()=>{
    if(busy||!selected)return;clearResult();busy=true;const id=++run,c=selected,date=$('date').value;render();
    try{const client=C.makeClient(c.w.fetch.bind(c.w),C.ORIGIN),result=await C.readStudent({client,b:c.b,date,onProgress:t=>{if(!closed&&run===id)$('status').textContent=t;}});if(!closed&&run===id){$('status').textContent='✓ 已核对。请与顺势原明细比较姓名、日期、已完成项和加做项。';show(result);}}
    catch(e){if(!closed&&run===id){$('result').replaceChildren();$('result').hidden=true;$('status').textContent=C.message(e);}}
    finally{busy=false;if(!closed)render();}
  };
  locate();
  shadow.querySelector('.badge').textContent='手机测试版 3 · 先核对一名学生';
  const mobileStyle=document.createElement('style');mobileStyle.textContent='section{width:100%;overflow-x:hidden}.wrap{min-width:0}input[type=date]{display:block;-webkit-appearance:none;appearance:none;min-width:0;max-width:100%;width:100%;min-height:48px;text-align:left}';shadow.append(mobileStyle);
})();
