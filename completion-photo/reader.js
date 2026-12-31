/* Read-only completion projection. No session/password/token/storage access. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.ShunshiPhoneCompletionCore=api;
})(globalThis,function(){
  'use strict';
  const ORIGIN='https://admin.ss-english.com';
  const ALLOWED={GetStudentByClassId:{method:'POST',keys:['ClassId','DeptId']},GetPlanList:{method:'GET',keys:['ClassId','deptId','page','limit','StudentId','StuRoleId','IsHavePlan','searchVal']},GetMyHistoryTask:{method:'POST',keys:['UserId']},GetDayPlanById:{method:'POST',keys:['UserId','PlanId']}};
  const positive=v=>/^[1-9]\d*$/.test(String(v));
  function check(ok,code){if(!ok)throw Error(code);}
  function stable(x){return JSON.stringify(x&&typeof x==='object'?Array.isArray(x)?x.map(v=>JSON.parse(stable(v))):Object.fromEntries(Object.keys(x).sort().map(k=>[k,JSON.parse(stable(x[k]))])):x??null);}
  function validDate(d){const p=new Date(d+'T00:00:00Z');return /^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(+p)&&p.toISOString().slice(0,10)===d;}
  function dateOf(p){const d=String(p.DayTime||p.StartTime||'').slice(0,10);check(validDate(d),'PLAN_DATE_UNKNOWN');return d;}
  function binding(r,{allowUnnamed=false}={}){
    const name=typeof r?.TrueName==='string'?r.TrueName.trim():'';
    check(r&&positive(r.UserId)&&positive(r.ClassId)&&positive(r.DeptId)&&(allowUnnamed||name),'STUDENT_BINDING_UNKNOWN');
    return {userId:String(r.UserId),classId:String(r.ClassId),deptId:String(r.DeptId),name};
  }
  function sameStudent(a,b){return a.userId===b.userId&&a.classId===b.classId&&a.deptId===b.deptId&&a.name===b.name;}
  function makeClient(fetcher,origin,{signal}={}){
    check(origin===ORIGIN,'OFFICIAL_SITE_REQUIRED');
    async function request(endpoint,params){
      const rule=ALLOWED[endpoint];check(rule&&stable(Object.keys(params).sort())===stable(rule.keys.slice().sort()),'READONLY_ENDPOINT_REQUIRED');
      for(const [k,v]of Object.entries(params))check(['StudentId','StuRoleId','searchVal'].includes(k)?v==='':positive(v),'QUERY_SCOPE_INVALID');
      if(endpoint==='GetPlanList')check(params.IsHavePlan==='1'&&Number(params.limit)<=55&&Number(params.page)<=100,'QUERY_SCOPE_INVALID');
      const body=new URLSearchParams(params),path='/Plan/DayPlan/'+endpoint,url=origin+path+(rule.method==='GET'?'?'+body:'');
      check(!signal?.aborted,'READ_CANCELLED');
      const controller=new AbortController(),abort=()=>controller.abort(),timer=setTimeout(abort,20000);signal?.addEventListener('abort',abort,{once:true});
      try{
        const response=await fetcher(url,{method:rule.method,credentials:'same-origin',redirect:'error',cache:'no-store',signal:controller.signal,headers:{'X-Requested-With':'XMLHttpRequest',...(rule.method==='POST'?{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8'}:{})},...(rule.method==='POST'?{body}:{})});
        check(response.ok,'HTTP_'+response.status);
        const actual=new URL(response.url||url);check(actual.origin===origin&&actual.pathname===path,'LOGIN_OR_REDIRECT');
        let value;try{value=await response.json();}catch{throw Error('LOGIN_OR_NON_JSON');}
        check(value&&typeof value==='object'&&!Array.isArray(value),'RESPONSE_UNKNOWN');return value;
      }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
    }
    async function plans(b){
      const rows=[],seen=new Set();let total=null;
      for(let page=1;page<=100;page++){
        const r=await request('GetPlanList',{ClassId:b.classId,deptId:b.deptId,page:String(page),limit:'55',StudentId:'',StuRoleId:'',IsHavePlan:'1',searchVal:''});
        check(r.code!=null&&Number(r.code)===0&&Array.isArray(r.data)&&r.count!=null&&r.count!==''&&Number.isSafeInteger(Number(r.count))&&Number(r.count)>=0,'PLAN_LIST_UNKNOWN');
        check(total===null||total===Number(r.count),'SNAPSHOT_CHANGED');total=Number(r.count);
        for(const row of r.data){const bb=binding(row,{allowUnnamed:true});check(bb.classId===b.classId&&bb.deptId===b.deptId&&!seen.has(bb.userId),'STUDENT_BINDING_MISMATCH');seen.add(bb.userId);rows.push(row);}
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
    async function roster(scope){
      const r=await request('GetStudentByClassId',{ClassId:String(scope.classId),DeptId:String(scope.deptId)});
      check(r.state==='success'&&Array.isArray(r.data),'ROSTER_UNKNOWN');
      const ids=new Set(),students=[];
      for(const row of r.data){
        if([true,1,'1','true'].includes(row.IsDel))continue;
        for(const [field,value]of [['ClassId',scope.classId],['DeptId',scope.deptId]])if(row[field]!=null)check(String(row[field])===String(value),'STUDENT_BINDING_MISMATCH');
        const b=binding({...row,ClassId:scope.classId,DeptId:scope.deptId},{allowUnnamed:true});check(!ids.has(b.userId),'ROSTER_DUPLICATE');ids.add(b.userId);
        if(typeof row.UserName==='string'&&row.UserName.trim())Object.defineProperty(b,'accountLabel',{value:row.UserName.trim().slice(0,80)});
        students.push(b);
      }
      return students.sort((a,b)=>a.userId.localeCompare(b.userId));
    }
    async function detail(b,p){const r=await request('GetDayPlanById',{UserId:b.userId,PlanId:String(p.Id)});check(r.state==='success'&&Array.isArray(r.data?.PlanList),'DETAIL_UNKNOWN');return r.data;}
    return {request,plans,history,detail,roster};
  }
  function selectPlans(row,history,date,b,{allowCompletionConflict=false}={}){
    const selected=new Map(),sources=new Map();
    const counts=p=>({completed:p.completed,total:p.total});
    const add=(p,source)=>{
      if(!p||typeof p!=='object'||Array.isArray(p)||!positive(p.Id))return;
      if(!p.DayTime&&!p.StartTime)return;
      if(dateOf(p)!==date)return;
      for(const [k,v]of [['UserId',b.userId],['ClassId',b.classId],['DeptId',b.deptId]])if(p[k]!=null)check(String(p[k])===v,'STUDENT_BINDING_MISMATCH');
      const q={Id:String(p.Id),date,completed:p.CompleteCount??null,total:p.TotalCount??p.TotalPlanCount??null};
      const old=selected.get(q.Id);
      if(old)for(const k of ['completed','total'])if(old[k]!=null&&q[k]!=null&&String(old[k])!==String(q[k])){
        const integer=v=>['number','string'].includes(typeof v)&&String(v).trim()!==''&&Number.isSafeInteger(Number(v))&&Number(v)>=0;
        // Reported history counters can overcount completed tasks (including
        // completed > total). Only the completed counter may be reconciled,
        // and only with a full class-list counter for the exact same plan.
        // Extraction and the final reread must still match that class counter.
        if(allowCompletionConflict&&k==='completed'&&sources.get(q.Id)==='student-history'&&source==='class-list'&&integer(old.completed)&&integer(q.completed)&&integer(old.total)&&integer(q.total)&&Number(old.total)===Number(q.total)&&Number(q.total)>0&&Number(q.completed)<=Number(q.total)){
          q.completionConflict={historyCompleted:Number(old.completed),classCompleted:Number(q.completed),total:Number(q.total)};continue;
        }
        const e=summaryError({comparison:'summary-sources',field:k,sources:[{source:sources.get(q.Id),...counts(old)},{source,...counts(q)}]});
        Object.defineProperty(e,'summaryPlan',{value:{Id:q.Id,date}});throw e;
      }
      selected.set(q.Id,{...old,...q,completed:q.completed??old?.completed??null,total:q.total??old?.total??null});
      sources.set(q.Id,source);
    };
    history.forEach(p=>add(p,'student-history'));Object.values(row).forEach(p=>add(p,'class-list'));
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
      if(!module)labelIssues.push('任务项目');if(module!=='自然拼读'){if(!unit&&!postTest)labelIssues.push('单元名称');if(!type)labelIssues.push('学习类型');}
      check(i.Target!=null&&i.Target!==''&&Number.isFinite(Number(i.Target))&&Number(i.Target)>0,'TASK_TARGET_UNKNOWN');
      const scalar=v=>v==null?null:typeof v==='string'?v.slice(0,240):['number','boolean'].includes(typeof v)?v:'['+typeof v+']';
      const rawLabels={ModuleName:scalar(g.ModuleName),ModuleItemName:scalar(m.ItemName),BookName:scalar(g.BookName),VersionName:scalar(g.VersionName),GroupStudyTypeName:scalar(g.StudyTypeName),DataItemName:scalar(d.ItemName),UnitTitle:scalar(i.UnitTitle),StudyTypeName:scalar(i.StudyTypeName),CategoryName:scalar(i.CategoryName),ModuleId:scalar(g.ModuleId),ItemType:scalar(i.ItemType),ItemTypeId:scalar(i.ItemTypeId),ItemName:scalar(i.ItemName),UnitName:scalar(i.UnitName)};
      out.push({id:String(i.Id),planId:String(plan.Id),module,rawModule,book:text(g.BookName),version,unit,unitId:String(i.UnitId??''),type,category:text(i.CategoryName),target:Number(i.Target),progress:i.Process==null?'未返回':String(i.Process),complete:String(i.IsComplete)==='1',contentId:String(c.ContentId??''),append:Number(a.AppendFlag)>0||!!c.AppendTitle,postTest,labelIssues,rawLabels});
    }
    check(out.length,'DETAIL_EMPTY');check(new Set(out.map(x=>x.id)).size===out.length,'DUPLICATE_TASK');
    const completed=out.filter(x=>x.complete).length;
    for(const [key,actual]of [['completed',completed],['total',out.length]])if(plan[key]!=null&&!(plan[key]!==''&&Number.isSafeInteger(Number(plan[key]))&&Number(plan[key])===actual))throw summaryError({comparison:'summary-detail',field:key,summary:{completed:plan.completed??null,total:plan.total??null},detail:{completed,total:out.length}});
    return out;
  }
  function shortBook(s){return String(s).replace(/[（(]\s*(?:19|20)\d{2}\s*[）)]/g,'').trim();}
  function readingUnit(title){
    const s=String(title||'').normalize('NFKC').trim();
    const m=s.match(/^(?:Unit|U)\s*0*([1-9]\d*)(?![\da-z])/i)||s.match(/^第\s*0*([1-9]\d*)\s*单元/);
    return m?'U'+m[1]:'';
  }
  function isTextReading(t){
    return (t.module==='同步课文'&&/跟读/.test(t.type))||
      (t.module==='智能篇章'&&(t.type==='智能篇章跟读'||t.type==='同步课文跟读'));
  }
  function format(name,all){
    const tasks=all.filter(x=>x.complete),unknown=all.filter(x=>x.labelIssues?.length).map(x=>x.id);
    if(unknown.length||!tasks.length)return {text:'',unknown};
    const rank={单词:0,词组:1,句子:2},books=new Map();
    for(const t of all){if(rank[t.module]===undefined||!t.book)continue;const label=shortBook(t.book);let x=books.get(label);if(!x){x={label,rank:rank[t.module],n:0};books.set(label,x);}x.rank=Math.min(x.rank,rank[t.module]);x.n++;}
    const main=[...books.values()].sort((a,b)=>a.rank-b.rank||b.n-a.n||a.label.localeCompare(b.label,'zh-CN'))[0]?.label||shortBook(all.find(t=>isTextReading(t)&&t.book)?.book||all.find(t=>(t.module==='智能练习'||t.module==='同步练习')&&t.book)?.book||'');
    const grade=+(name.match(/^([1-9])[.．]/)?.[1]||0),units=new Map(),extras=new Map();
    function extra(t,label,unit){const suffix=label==='课文跟读'&&shortBook(t.book)!==main&&grade!==6?'（'+shortBook(t.book)+'）':'';const k=label+suffix;if(!extras.has(k))extras.set(k,{label,suffix,unit,keys:new Set(),sum:0});return extras.get(k);}
    // Count verified exercise records across plans, never the target score.
    const phonics=new Set();
    for(const t of tasks){
      if(t.module==='自然拼读'){phonics.add(t.id);continue;}
      const articleKey=t.postTest?JSON.stringify(['listening-post-test',t.id]):JSON.stringify([t.book,t.version,t.unitId,t.unit]),challenge=/闯关/.test(t.category+' '+t.type);
      const wordDictation=t.module==='单词'&&t.type==='默写'&&['新课学习','单元闯关'].includes(t.category);
      if(wordDictation||(['单词','词组','句子'].includes(t.module)&&/^(跟读|记忆|翻译|听力|听写)$/.test(t.type))){
        const u=t.unit.replace(/^Unit\s*(\d+)/i,'U$1'),suffix=shortBook(t.book)!==main&&!(grade===6&&t.module==='句子')?' · '+shortBook(t.book):'',k=JSON.stringify([t.module,t.book,t.version,u]);
        if(!units.has(k))units.set(k,{unit:u+suffix,module:t.module,items:[]});
        const text=challenge?'完成'+t.module+t.type+'闯关':t.module+t.type+t.target+'个';units.get(k).items.push({text,order:/跟读/.test(t.type)?0:challenge?2:1});
      }else if(isTextReading(t)){
        const group=extra(t,'课文跟读','篇'),u=readingUnit(t.unit);
        if(!group.byUnit)group.byUnit=new Map();
        if(!group.byUnit.has(u))group.byUnit.set(u,new Set());
        group.byUnit.get(u).add(articleKey);
      }
      else if(t.module==='课文背诵'||/课文背诵/.test(t.type))extra(t,'课文背诵','篇').keys.add(articleKey);
      else if(t.module==='智能阅读')extra(t,'智能阅读','篇').keys.add(articleKey);
      else if(t.module==='时文阅读')extra(t,'时文阅读','篇').keys.add(articleKey);
      else if(t.module==='音标'||t.type==='音标学习')extra(t,'音标学习','个').keys.add(articleKey);
      else if(t.module==='同步练习'||t.module==='智能练习')extra(t,'同步练习','个').keys.add(JSON.stringify([articleKey,t.type]));
      else if(t.module==='语法'&&/智能学练/.test(t.type)){extra(t,'语法智能学练','个').sum+=t.target;}
      else if(t.module==='专项训练'&&['阅读理解','选词填空','完形填空','选句填空','听力选择'].includes(t.book))extra(t,t.book,'篇').keys.add(articleKey);
      else if(t.module==='阅读理解')extra(t,'阅读理解','篇').keys.add(articleKey);
      else unknown.push(t.id);
    }
    if(unknown.length)return {text:'',unknown};
    let text=name+'\n今日学习'+(main||'相关教材');
    for(const g of units.values())text+='\n'+g.unit+'\n'+g.items.sort((a,b)=>a.order-b.order).map(x=>x.text).join('\n');
    if(phonics.size)text+='\n完成自然拼读'+phonics.size+'个';
    for(const x of extras.values()){
      if(x.byUnit){
        const number=u=>u?Number(u.slice(1)):Infinity;
        for(const [u,articles] of [...x.byUnit].sort(([a],[b])=>number(a)-number(b))){
          text+='\n完成'+u+x.label+articles.size+x.unit+x.suffix+(u?'':'（未标单元）');
        }
      }else text+='\n完成'+x.label+(x.sum+x.keys.size)+x.unit+x.suffix;
    }
    return {text:text+'\n继续加油[加油][加油][加油]',unknown};
  }
  function diagnostics(result){
    const unknown=new Set(result.unknown);
    return {type:'顺势完成情况字段核对',version:'2026-12-31-photo29',student:result.name,date:result.date,completed:result.completed,total:result.total,queriedAt:result.finishedAt,
      problems:result.tasks.flatMap((t,n)=>unknown.has(t.id)?[{row:n+1,status:t.complete?'已完成':'未完成',missing:t.labelIssues?.length?t.labelIssues:['打卡分类待核对'],module:t.module||null,book:t.book||null,version:t.version||null,unit:t.unit||null,studyType:t.type||null,category:t.category||null,target:t.target,progress:t.progress,fields:t.rawLabels||null}]:[])};
  }
  function summaryError(info){
    // Only count values and fixed labels leave this helper; no plan/account IDs
    // or raw endpoint responses are included in owner-side copied diagnostics.
    const safe=v=>v==null?null:typeof v==='number'&&Number.isFinite(v)?v:typeof v==='string'&&/^\d{1,10}$/.test(v)?v:'invalid';
    const pair=p=>({completed:safe(p?.completed),total:safe(p?.total)}),e=Error('SUMMARY_DISAGREES');
    e.summaryCheck={comparison:info.comparison,field:info.field,...(info.sources?{sources:info.sources.map(s=>({source:s.source,...pair(s)}))}:{}),...(info.summary?{summary:pair(info.summary)}:{}),...(info.detail?{detail:pair(info.detail)}:{})};return e;
  }
  async function inspectSummary({error,client,b,date,call,onProgress}){
    const plan=error.summaryPlan;if(!plan||error.summaryCheck?.comparison!=='summary-sources')return;
    const info=error.summaryCheck;
    const count=p=>{const safe=v=>v==null?null:/^\d{1,10}$/.test(String(v))?Number(v):'invalid';return p?{completed:safe(p.CompleteCount),total:safe(p.TotalCount??p.TotalPlanCount)}:null;};
    const failure=e=>/^[A-Z][A-Z0-9_]*$/.test(e?.message||'')?e.message:'DIAGNOSTIC_UNAVAILABLE';
    onProgress('汇总不一致，正在只读核对实际明细数量……');
    try{
      const first=await call(()=>client.detail(b,plan)),rows=extract(first,b,{Id:plan.Id}),second=await call(()=>client.detail(b,plan));
      // A diagnostic cannot be used as a completion result or publication input.
      info.detail={completed:rows.filter(t=>t.complete).length,total:rows.length,stable:stable(first)===stable(second)};
    }catch(e){info.detail={errorCode:failure(e)};}
    try{
      const history=await call(()=>client.history(b)),rows=await call(()=>client.plans(b)),row=rows.find(x=>String(x.UserId)===b.userId);
      check(row&&sameStudent(binding(row),b),'STUDENT_BINDING_MISMATCH');
      const h=history.find(p=>String(p.Id)===plan.Id&&dateOf(p)===date),r=Object.values(row).find(p=>p&&typeof p==='object'&&String(p.Id)===plan.Id&&dateOf(p)===date);
      info.rechecked={history:count(h),classList:count(r)};
    }catch(e){info.rechecked={errorCode:failure(e)};}
  }
  async function readStudent({client,b,date,onProgress=()=>{},preparedRow=null,shouldStop=()=>false}){
    check(validDate(date),'DATE_INVALID');const startedAt=new Date().toISOString();
    const call=async fn=>{check(!shouldStop(),'READ_CANCELLED');return fn();};
    onProgress('正在核对学生姓名和任务日期……');
    const beforeRows=preparedRow?[preparedRow]:await call(()=>client.plans(b)),row=beforeRows.find(x=>String(x.UserId)===b.userId);
    check(row&&sameStudent(binding(row),b),'STUDENT_BINDING_MISMATCH');
    const beforeHistory=await call(()=>client.history(b));let plans;
    try{plans=selectPlans(row,beforeHistory,date,b,{allowCompletionConflict:true});}catch(e){if(e.message==='SUMMARY_DISAGREES')await inspectSummary({error:e,client,b,date,call,onProgress});throw e;}
    check(plans.length,'NO_CONFIRMED_PLAN');check(plans.length<=12,'TOO_MANY_PLANS');
    let tasks=[];const originals=[],details=[];
    const identities=ps=>stable(ps.map(p=>({Id:p.Id,date:p.date})));
    for(let n=0;n<plans.length;n++){
      onProgress('正在读取任务明细 '+(n+1)+' / '+plans.length+'……');const detail=await call(()=>client.detail(b,plans[n]));originals.push(stable(detail));details.push(detail);
      try{tasks.push(...extract(detail,b,plans[n]));}
      catch(e){
        if(e.message!=='SUMMARY_DISAGREES'||e.summaryCheck?.field!=='completed'||plans[n].completionConflict)throw e;
        // Batch list counters were deliberately omitted because they were read
        // earlier. Fetch a fresh, class-scoped list only on this discrepancy.
        const freshRows=await call(()=>client.plans(b)),fresh=freshRows.find(x=>String(x.UserId)===b.userId);
        check(fresh&&sameStudent(binding(fresh),b),'STUDENT_BINDING_MISMATCH');
        const reconciled=selectPlans(fresh,beforeHistory,date,b,{allowCompletionConflict:true});
        check(identities(plans)===identities(reconciled),'SNAPSHOT_CHANGED');
        check(reconciled[n].completionConflict,'SUMMARY_DISAGREES');
        plans=reconciled;tasks=details.flatMap((d,index)=>extract(d,b,plans[index]));
      }
    }
    check(new Set(tasks.map(x=>x.id)).size===tasks.length,'DUPLICATE_TASK');
    onProgress('正在再次核对，检查读取期间有无变动……');
    for(let n=0;n<plans.length;n++)check(stable(await call(()=>client.detail(b,plans[n])))===originals[n],'SNAPSHOT_CHANGED');
    const summaryReconciled=plans.some(p=>p.completionConflict);
    const afterHistory=await call(()=>client.history(b)),afterRows=preparedRow&&!summaryReconciled?[preparedRow]:await call(()=>client.plans(b)),afterRow=afterRows.find(x=>String(x.UserId)===b.userId);
    check(afterRow&&sameStudent(binding(afterRow),b),'STUDENT_BINDING_MISMATCH');
    check(stable(plans)===stable(selectPlans(afterRow,afterHistory,date,b,{allowCompletionConflict:true})),'SNAPSHOT_CHANGED');
    const formatted=format(b.name,tasks);
    const planSummaries=plans.map(p=>{const rows=tasks.filter(t=>t.planId===p.Id);return {Id:p.Id,completed:rows.filter(t=>t.complete).length,total:rows.length};});
    return {name:b.name,date,startedAt,finishedAt:new Date().toISOString(),tasks,completed:tasks.filter(t=>t.complete).length,total:tasks.length,planCount:plans.length,planSummaries,summaryReconciled,...formatted};
  }
  function gradeOf(name){
    const text=String(name||'').trim(),n=text.match(/(?:^|[^\d])([1-9])\s*[.．年]/);if(n)return Number(n[1]);
    const zh=text.match(/([一二三四五六七八九])年级/);return zh?'一二三四五六七八九'.indexOf(zh[1])+1:0;
  }
  function planHints(row,b){
    const out={UserId:b.userId,ClassId:b.classId,DeptId:b.deptId,TrueName:b.name};
    // Class counters were read earlier. Use them to discover plan IDs, while each
    // student's fresh history/detail supplies the completion counters.
    if(row)for(const [key,p]of Object.entries(row))if(p&&typeof p==='object'&&!Array.isArray(p)&&positive(p.Id)&&(p.DayTime||p.StartTime))out[key]={Id:p.Id,UserId:b.userId,ClassId:b.classId,DeptId:b.deptId,DayTime:p.DayTime,StartTime:p.StartTime};
    return out;
  }
  function fatalRead(e){return /HTTP_40[13]|LOGIN|REDIRECT|STUDENT_BINDING_MISMATCH/.test(e?.message||'');}
  // Only a previously verified roster or explicit owner confirmation links accounts.
  // Persist a digest of the class, exact name and complete ID set, never task data.
  const knownRosters=new Map([
    ['24530:3356',['2026-12-21','df822024a7a357b5d74e34d9c8e888f3f554d79dd8622a0b7544f2f948f31bb5']],
    ['17454:3356',['2026-12-03','c1d182939f845d41cf5e939f5fd57e6ad82586e2c8eed12630a20b8eb4aa1a81']]
  ]);
  async function fingerprint(value){
    if(!globalThis.crypto?.subtle)return '';
    const data=new TextEncoder().encode(JSON.stringify(value));
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),n=>n.toString(16).padStart(2,'0')).join('');
  }
  function accountDecision(group){
    const available=group.entries.filter(e=>e.result);
    if(group.entries.some(e=>!e.planVerified||e.duplicateAccount||e.classKey!==group.classKey||e.b.name!==group.name||
      !(e.result?['ok','review'].includes(e.status)&&e.result.name===e.b.name&&e.result.date===group.date:
        e.status==='no-record'&&e.error?.code==='NO_CONFIRMED_PLAN')))return 'blocked';
    if(available.length>1)return 'conflict';
    if(!group.confirmed)return 'unconfirmed';
    return available.length?'active':'none';
  }
  async function checkRenewalPairs(batch,g,afterMap,lookup){
    const known=knownRosters.get(g.key);
    if(!known)return;
    const names=new Map();
    for(const e of batch.entries){
      if(!e.b.name||!e.duplicateName)continue;
      if(!names.has(e.b.name))names.set(e.b.name,[]);
      names.get(e.b.name).push(e);
    }
    const candidates=[];
    for(const [name,entries] of names){
      if(entries.length<2||entries.some(e=>e.classKey!==g.key||e.duplicateAccount))continue;
      const ids=entries.map(e=>e.b.userId).sort();
      if(new Set(ids).size!==ids.length)continue;
      candidates.push([name,...ids]);
    }
    if(!candidates.length)return;
    candidates.sort((a,b)=>a[0]<b[0]?-1:1);
    const knownBatch=batch.date>=known[0]&&await fingerprint([g.key,candidates])===known[1];
    for(const tuple of candidates){
      const name=tuple[0],entries=names.get(name);
      for(const e of entries){
        const summaries=e.result?.planSummaries||[];
        e.planVerified=(!e.result||summaries.length>0)&&[g.rowMap,afterMap].every(map=>{
          let found;try{found=selectPlans(map.get(e.b.userId)||{},[],batch.date,e.b);}catch{return false;}
          return found.length===summaries.length&&found.every(p=>summaries.some(q=>q.Id===p.Id));
        });
      }
      const key=await fingerprint(['caishi-renewal-v1',g.key,tuple]);
      const saved=key?lookup(key):null;
      const confirmed=saved===true||(saved!==false&&knownBatch);
      batch.renewals.push({key,entries,classKey:g.key,name,date:batch.date,confirmed,remember:knownBatch&&saved==null});
    }
  }
  function teacherEntries(batch){
    if(!batch.finalVerified||batch.running||batch.stopped||batch.error)return batch.entries;
    const skip=new Set(),resolved=new Map();
    for(const group of batch.renewals||[]){
      const decision=accountDecision(group);
      if(!['active','none'].includes(decision)||group.date!==batch.date)continue;
      const chosen=group.entries.find(e=>e.result)||group.entries[0];
      for(const e of group.entries)if(e!==chosen)skip.add(e);
      resolved.set(chosen,{...chosen,duplicateName:false,verifiedRenewal:true,
        error:decision==='none'?null:chosen.error,status:decision==='none'?'no-task':chosen.status});
    }
    return batch.entries.filter(e=>!skip.has(e)).map(e=>resolved.get(e)||e);
  }
  async function readBatch({client,anchor=null,scope=anchor,label='',classes=null,date,signal,onUpdate=()=>{},lookupRenewal=()=>null}){
    check(validDate(date),'DATE_INVALID');const sources=classes||[{client,anchor,scope,label}];
    check(Array.isArray(sources)&&sources.length>0,'STUDENT_BINDING_UNKNOWN');
    const keys=new Set(),groups=sources.map(source=>{
      const s=source.scope;check(s&&positive(s.classId)&&positive(s.deptId),'STUDENT_BINDING_UNKNOWN');
      const scope={classId:String(s.classId),deptId:String(s.deptId)},key=scope.classId+':'+scope.deptId;
      check(!keys.has(key),'CLASS_SCOPE_DUPLICATE');keys.add(key);
      if(source.anchor)check(source.anchor.classId===scope.classId&&source.anchor.deptId===scope.deptId,'STUDENT_BINDING_MISMATCH');
      return {...source,scope,key,info:{key,label:source.label||'',status:'pending',total:null,read:0,finalVerified:false,error:null}};
    });
    const startedAt=new Date().toISOString();let halted=false,next=0;
    const stopped=()=>halted||!!signal?.aborted;
    const batch={date,startedAt,finishedAt:null,total:0,read:0,running:true,stopped:false,finalVerified:false,error:null,classes:groups.map(g=>g.info),entries:[],renewals:[]};
    const pair=async(...jobs)=>{const results=await Promise.allSettled(jobs.map(job=>Promise.resolve().then(job))),failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;return results.map(r=>r.value);};
    const fail=(g,e)=>{g.info.status='error';g.info.error=message(e);batch.error=(g.info.label?g.info.label+'：':'')+message(e);};
    for(const g of groups){
      if(stopped())break;
      try{
        const [roster,rows]=await pair(()=>g.client.roster(g.scope),()=>g.client.plans(g.scope));
        check(roster.every(b=>b.classId===g.scope.classId&&b.deptId===g.scope.deptId),'STUDENT_BINDING_MISMATCH');
        if(g.anchor)check(roster.some(b=>sameStudent(b,g.anchor)),'STUDENT_BINDING_MISMATCH');
        g.roster=roster;g.rosterMap=new Map(roster.map(b=>[b.userId,b]));g.rowMap=new Map(rows.map(row=>[String(row.UserId),row]));
        for(const row of rows){const b=binding(row,{allowUnnamed:true});check(g.rosterMap.has(b.userId)&&sameStudent(b,g.rosterMap.get(b.userId)),'STUDENT_BINDING_MISMATCH');}
        g.info.total=roster.length;g.info.status='reading';
        batch.entries.push(...roster.map((b,n)=>({b,classKey:g.key,classLabel:g.info.label,displayName:b.name||'姓名未登记（记录 '+(n+1)+'）',grade:gradeOf(b.name),duplicateName:false,duplicateAccount:false,status:'pending',result:null,error:null})));
      }catch(e){
        if(!classes)throw e;
        if(signal?.aborted)break;
        fail(g,e);if(fatalRead(e))halted=true;
      }
    }
    const nameCounts=new Map(),accountCounts=new Map();for(const entry of batch.entries){const b=entry.b;if(b.name)nameCounts.set(b.name,(nameCounts.get(b.name)||0)+1);const key=b.deptId+':'+b.userId;accountCounts.set(key,(accountCounts.get(key)||0)+1);}
    for(const entry of batch.entries){entry.duplicateAccount=accountCounts.get(entry.b.deptId+':'+entry.b.userId)>1;entry.duplicateName=!!entry.b.name&&nameCounts.get(entry.b.name)>1||entry.duplicateAccount;}
    batch.total=batch.entries.length;const groupMap=new Map(groups.map(g=>[g.key,g]));
    const publish=()=>{for(const g of groups)g.info.read=batch.entries.filter(e=>e.classKey===g.key&&!['pending','reading'].includes(e.status)).length;onUpdate(batch);};publish();
    async function worker(){
      while(!stopped()){
        const index=next++;if(index>=batch.entries.length)return;const entry=batch.entries[index];
        if(!entry.b.name||entry.duplicateAccount){entry.status='identity';entry.error=entry.duplicateAccount?{code:'ACCOUNT_IN_MULTIPLE_CLASSES',text:'同一账号出现在多个班级，请先在原页面核对归属，本次不合并或生成打卡文字。'}:{code:'STUDENT_NAME_MISSING',text:'该账号未登记学生姓名，请先在顺势原页面核对。未按登录账号推测姓名。'};batch.read++;publish();continue;}
        const g=groupMap.get(entry.classKey);entry.status='reading';publish();
        try{const result=await readStudent({client:g.client,b:entry.b,date,preparedRow:planHints(g.rowMap.get(entry.b.userId),entry.b),shouldStop:stopped});entry.result=result;entry.status=result.unknown.length?'review':'ok';}
        catch(e){
          if(signal?.aborted||e.message==='READ_CANCELLED'){entry.status='pending';entry.error=null;return;}
          entry.error={code:e.message,text:message(e)};entry.status=e.message==='NO_CONFIRMED_PLAN'?'no-record':'error';
          if(fatalRead(e)){halted=true;batch.error=message(e);}
        }
        batch.read++;publish();
      }
    }
    await Promise.all([worker(),worker()]);
    batch.stopped=!!signal?.aborted;
    for(const g of groups){
      if(stopped())break;
      if(g.info.status==='error'||!g.roster)continue;
      try{
        const [afterRoster,afterRows]=await pair(()=>g.client.roster(g.scope),()=>g.client.plans(g.scope));
        check(stable(g.roster)===stable(afterRoster)&&g.roster.every((b,i)=>b.accountLabel===afterRoster[i].accountLabel),'ROSTER_CHANGED');
        const afterMap=new Map(afterRows.map(r=>[String(r.UserId),r]));
        for(const row of afterRows){const b=binding(row,{allowUnnamed:true});check(g.rosterMap.has(b.userId)&&sameStudent(b,g.rosterMap.get(b.userId)),'STUDENT_BINDING_MISMATCH');}
        for(const entry of batch.entries){
          if(entry.classKey!==g.key||!entry.result)continue;
          const after=afterMap.get(entry.b.userId),before=g.rowMap.get(entry.b.userId),observed=after?selectPlans(after,[],date,entry.b):[],old=before?selectPlans(before,[],date,entry.b):[],plans=entry.result.planSummaries;
          const changed=observed.some(p=>{const found=plans.find(s=>s.Id===p.Id);return !found||['completed','total'].some(k=>p[k]!=null&&Number(p[k])!==found[k]);})||old.some(p=>!observed.some(q=>q.Id===p.Id));
          if(changed){entry.result=null;entry.status='changed';entry.error={code:'SNAPSHOT_CHANGED',text:'该学生在本次读取后又有任务变化，请点“重新读取”。'};}
        }
        await checkRenewalPairs(batch,g,afterMap,lookupRenewal);
        g.info.finalVerified=true;g.info.status='verified';
      }catch(e){fail(g,e);if(fatalRead(e))halted=true;}
      publish();
    }
    batch.stopped=!!signal?.aborted;batch.finalVerified=!stopped()&&groups.every(g=>g.info.finalVerified);
    batch.running=false;batch.finishedAt=new Date().toISOString();publish();return batch;
  }
  const errors={OFFICIAL_SITE_REQUIRED:'请先在 Safari 登录顺势每日任务页面，再点这个书签。',STUDENT_BINDING_UNKNOWN:'当前页面没有可确认的学生信息，请先在原页面搜索一名学生。',STUDENT_BINDING_MISMATCH:'学生身份与当前班级记录不一致，已停止。请返回原页面重新搜索。',NO_CONFIRMED_PLAN:'没有查到该日期可核对的任务记录，不能据此认定没有任务。请核对日期和原页面。',SNAPSHOT_CHANGED:'读取期间任务或完成状态发生变化。这次结果已丢弃，请稍后重新读取。',SUMMARY_DISAGREES:'官方汇总数量与明细不一致，已停止生成打卡文字。请先核对原页面。',COMPLETION_UNKNOWN:'发现无法识别的完成状态，已停止生成，避免误报。',TASK_LABEL_UNKNOWN:'任务名称或学习类型不完整，已停止生成，请核对原页面。'};
  function message(e){const code=e?.message||String(e);if(code==='ROSTER_CHANGED')return '读取期间班级名单发生变化，本次结果暂不能复制，请重新读取。';if(code==='READ_CANCELLED')return '已停止读取。';if(/HTTP_40[13]|LOGIN|redirect|Failed to fetch|Load failed/.test(code))return '登录已失效、页面跳转或网络请求被拦截。请返回顺势页面确认仍可查看明细，再重新打开助手。';if(/Abort/.test(code)||e?.name==='AbortError')return '读取超时，请确认手机网络后重试。';return errors[code]||'本次未能完成核对，请返回原页面检查。错误：'+code;}
  return {ORIGIN,positive,validDate,binding,sameStudent,makeClient,selectPlans,extract,format,diagnostics,readStudent,readBatch,teacherEntries,accountDecision,gradeOf,message,stable};
});

/* Local device photos only. No upload, classroom request, or face recognition. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ShunshiTeacherPhotos=api;})(globalThis,function(){
  'use strict';
  function install({data,onChange}){
    const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!=null)node.textContent=text;if(cls)node.className=cls;return node;},tools=document.getElementById('photo-tools');
    if(location.origin!=='https://wuyou3363-stack.github.io'||!location.pathname.startsWith('/student-checkin-test/photo/')){tools.append(el('p','这是发布前预览。拍照请打开正式的“彩石拍照打卡”老师网址，照片才能保留在同一个地方。','photo-note'));return {beforeRender(){},visible(){return true;},decorate(){}};}
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),part=k=>parts.find(p=>p.type===k).value,today=part('year')+'-'+part('month')+'-'+part('day');
    let workDate=today,mode='all',records=new Map(),db=null,ready=false,storageError='',loadId=0,processing=false,focus=null,modal=null,prepared=[],savedFiles=[],preparedImages=[],lastShare=null,prepareId=0;const cardURLs=new Set(),modalURLs=new Set();
    const identity=s=>({name:s.name,className:data.classes[s.classIndex].name,grade:s.grade}),keyFor=(who,date=workDate)=>JSON.stringify(['caishi-photo-v1',date,who.className,who.name]),recordFor=s=>records.get(keyFor(identity(s))),canCopy=s=>s?.status==='ok'&&data.date===workDate;
    const currentText=s=>canCopy(s)?s.text:'',group=grade=>grade===3?'三年级家长群':grade===4?'四年级家长群':grade===5||grade===6?'五六年级家长群':'年级未识别，请核对家长群';
    const duplicates=new Map();data.students.forEach(s=>{const key=keyFor(identity(s));duplicates.set(key,(duplicates.get(key)||0)+1);});
    const identifiable=s=>s&&s.status!=='identity'&&!s.name.startsWith('姓名未登记')&&(duplicates.get(keyFor(identity(s),today))||0)<2;
    function state(record,s){if(!record?.photos?.length)return 'none';if(!record.sent)return 'pending';if(JSON.stringify(record.sent.photoIds)!==JSON.stringify(record.photos.map(p=>p.id)))return 'pending';return record.sent.text===currentText(s)?'sent':'changed';}
    const stateText={none:'尚未拍照',pending:'已拍照，待发送',sent:'已手动标记发送',changed:'打卡文字有更新，需补发'};
    function url(blob,set){const value=URL.createObjectURL(blob);set.add(value);return value;}
    function revoke(set){for(const value of set)URL.revokeObjectURL(value);set.clear();}
    function photoBlob(photo){if(photo.bytes instanceof ArrayBuffer||ArrayBuffer.isView(photo.bytes))return new Blob([photo.bytes],{type:photo.mime||'image/jpeg'});if(photo.blob instanceof Blob)return photo.blob;throw Error('PHOTO_DATA_UNREADABLE');}
    async function bytesOf(blob){
      function limited(promise){let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('PHOTO_READ_TIMEOUT')),8000);})]).finally(()=>clearTimeout(timer));}
      let bytes;try{bytes=await limited(blob.arrayBuffer());}catch{bytes=await limited(new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error||Error('PHOTO_DATA_UNREADABLE'));reader.readAsArrayBuffer(blob);}));}
      if(!(bytes instanceof ArrayBuffer)||!bytes.byteLength)throw Error('PHOTO_DATA_UNREADABLE');return bytes;
    }
    async function dataURL(file){const bytes=new Uint8Array(await bytesOf(file));let binary='';for(let n=0;n<bytes.length;n+=8192)binary+=String.fromCharCode(...bytes.subarray(n,n+8192));return 'data:'+file.type+';base64,'+btoa(binary);}
    function supportsShare(files){try{return typeof navigator.share==='function'&&(typeof navigator.canShare!=='function'||navigator.canShare({files}));}catch{return false;}}
    async function migrate(record){
      const converted=new Map();for(const photo of record.photos){if(photo.bytes||!(photo.blob instanceof Blob))continue;try{const bytes=await bytesOf(photo.blob);await imageOf(new Blob([bytes],{type:photo.blob.type||'image/jpeg'}));const {blob,...meta}=photo;converted.set(photo.id,{...meta,bytes,mime:blob.type||'image/jpeg'});}catch{}}
      if(!converted.size)return record;return mutate(record,record.date,r=>({...r,photos:r.photos.map(p=>converted.has(p.id)&&!p.bytes?converted.get(p.id):p)}));
    }
    function showPhoto(image,photo,set){image.alt=image.alt||'本机照片';image.onerror=()=>{image.hidden=true;const warning=el('p','这张照片暂时无法读取，记录仍保留。请点“尝试恢复本机照片”；仍失败可从相册补选。','photo-warning');image.after(warning);};try{image.src=url(photoBlob(photo),set);}catch{image.onerror();}}
    function storageMessage(error){return /Quota/i.test(error?.name||'')?'手机可用存储不足，照片未保存。请先保存重要照片、清理空间，再重试。':'此浏览器未能保存照片。请用同一台手机的 Safari、Chrome 或系统浏览器打开；打卡文字仍可复制。';}
    function openDB(){return new Promise((resolve,reject)=>{if(!globalThis.indexedDB){reject(Error('NO_LOCAL_DATABASE'));return;}const request=indexedDB.open('shunshi-caishi-local-photos-v1',1);request.onupgradeneeded=()=>{const store=request.result.createObjectStore('records',{keyPath:'key'});store.createIndex('date','date');};request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('DATABASE_BLOCKED'));request.onsuccess=()=>{const result=request.result;result.onversionchange=()=>result.close();resolve(result);};});}
    function allForDate(date){return new Promise((resolve,reject)=>{const tx=db.transaction('records','readonly'),request=tx.objectStore('records').index('date').getAll(date);let result;request.onsuccess=()=>{result=request.result;};tx.oncomplete=()=>resolve(result||[]);tx.onabort=tx.onerror=()=>reject(tx.error||request.error);});}
    function mutate(who,date,fn){return new Promise((resolve,reject)=>{const key=keyFor(who,date),tx=db.transaction('records','readwrite'),store=tx.objectStore('records'),request=store.get(key);let result;request.onsuccess=()=>{try{result=fn(request.result||{key,date,...who,photos:[],sent:null});if(result)store.put(result);else store.delete(key);}catch(error){tx.abort();reject(error);}};tx.oncomplete=()=>resolve(result);tx.onabort=tx.onerror=()=>reject(tx.error||request.error||Error('LOCAL_SAVE_FAILED'));});}
    async function load(){const id=++loadId,date=workDate;ready=false;refreshTools();onChange();try{if(!db)db=await openDB();const rows=await allForDate(date),safe=[];for(const row of rows){if(id!==loadId)return;try{safe.push(await migrate(row));}catch{safe.push(row);}}if(id!==loadId)return;records=new Map(safe.map(r=>[r.key,r]));ready=true;storageError='';}catch(error){if(id!==loadId)return;storageError=storageMessage(error);}refreshTools();onChange();}
    function refreshTools(){
      const dataNote=document.getElementById('data-details');tools.replaceChildren();const more=el('details',null,'photo-tools-more'),moreTitle=el('summary','其他日期照片');more.append(moreTitle);
      const counts={pending:0,sent:0};for(const student of data.students){const status=state(recordFor(student),student);if(status==='sent')counts.sent++;else if(status==='pending'||status==='changed')counts.pending++;}const tabs=el('div',null,'grades');for(const [value,label]of [['all','所有学生'],['pending',workDate===today?'今日待发':'当日待发'],['sent',workDate===today?'今日已发':'当日已发']]){const b=el('button',label,'pill');b.dataset.photoMode=value;b.setAttribute('aria-pressed',String(mode===value));if(value!=='all'){const badge=el('span',ready?String(counts[value]):'…','photo-count');badge.setAttribute('aria-hidden','true');b.append(badge);b.setAttribute('aria-label',label+(ready?'，'+counts[value]+'名学生':'，正在读取'));}b.onclick=()=>{mode=value;refreshTools();onChange();};tabs.append(b);}tools.append(tabs);
      const entries=[...records.values()].filter(r=>r.photos.length),find=r=>data.students.find(s=>keyFor(identity(s))===r.key),pending=entries.filter(r=>state(r,find(r))!=='sent').length;
      const note=el('p',ready?'照片日期：'+workDate+' · 本机已拍 '+entries.length+' 名 · 待发 '+pending+' 名':storageError||'正在读取本机照片……','photo-note');note.id='photo-status-note';note.setAttribute('role','status');if(dataNote)tools.append(dataNote);tools.append(note);
      if(data.date!==workDate)tools.append(el('p','网站任务日期是 '+data.date+'。可以先给今天的学生拍照；请老师发布 '+workDate+' 的任务后刷新，再复制配套打卡文字。','photo-warning'));
      const options=el('div'),label=el('label','查看其他日期的本机照片'),dateInput=el('input');dateInput.type='date';dateInput.value=workDate;dateInput.max=today;dateInput.disabled=processing;dateInput.setAttribute('aria-label','照片日期');dateInput.onchange=()=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(dateInput.value)||dateInput.value>today)return;close();workDate=dateInput.value;load();};label.append(dateInput);options.append(label);more.append(options);const optionHost=document.getElementById('photo-options');if(optionHost)optionHost.replaceChildren(more);else tools.append(more);
      const unmatched=entries.filter(r=>!find(r));if(unmatched.length){const box=el('details'),title=el('summary','本机有 '+unmatched.length+' 名学生的照片暂未匹配当前名单');box.append(title);for(const r of unmatched){const b=el('button','查看 '+r.name+' · '+r.className);b.onclick=()=>open(null,r);box.append(b);}tools.append(box);}
    }
    function beforeRender(){revoke(cardURLs);}
    function visible(s){const status=state(recordFor(s),s);return mode==='all'||mode==='sent'&&status==='sent'||mode==='pending'&&status!=='none'&&status!=='sent';}
    function decorate(s,card){
      const record=recordFor(s),box=el('div',null,'photo-card'),label=el('p',stateText[state(record,s)],'photo-state');box.append(label);
      if(record?.photos?.length){const image=el('img');image.alt=s.name+'的本机照片';image.loading='lazy';image.className='photo-thumb';box.append(image);showPhoto(image,record.photos[0],cardURLs);}
      const button=el('button',storageError&&!ready?'查看打卡文字':record?.photos?.length?'查看照片／发送打卡':'给这名学生拍照','photo-open');button.disabled=(!ready&&!storageError)||processing||!identifiable(s);button.onclick=()=>open(s);box.append(button);if(!identifiable(s))box.append(el('p','姓名或班级存在歧义，请先让老师核对名单。','stamp'));card.append(box);
    }
    function close(){if(processing)return;prepareId++;revoke(modalURLs);prepared=[];savedFiles=[];preparedImages=[];modal?.remove();modal=null;focus=null;document.documentElement.style.overflow='';}
    function open(s,record=null){if(processing)return;close();document.activeElement?.blur();focus={s,who:s?identity(s):{name:record.name,className:record.className,grade:record.grade},date:record?.date||workDate};modal=el('div',null,'photo-modal');modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-label','照片打卡：'+focus.who.name);document.body.append(modal);document.documentElement.style.overflow='hidden';renderModal();}
    async function imageOf(blob){const src=URL.createObjectURL(blob),image=new Image();try{await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('IMAGE_DECODE_FAILED'));image.src=src;});return image;}finally{URL.revokeObjectURL(src);}}
    async function compress(file){if(file.type&&!file.type.startsWith('image/'))throw Error('IMAGE_DECODE_FAILED');const image=await imageOf(file),scale=Math.min(1,1800/Math.max(image.naturalWidth,image.naturalHeight)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('IMAGE_DECODE_FAILED')),'image/jpeg',.87));}
    async function marked(photo,owner,index){
      const image=await imageOf(photoBlob(photo)),canvas=document.createElement('canvas'),scale=Math.min(1,1200/image.naturalWidth,1800/image.naturalHeight),photoWidth=Math.max(1,Math.round(image.naturalWidth*scale)),photoHeight=Math.max(1,Math.round(image.naturalHeight*scale)),band=190;canvas.width=1200;canvas.height=photoHeight+band;const ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#087da9';ctx.fillRect(0,0,canvas.width,band);ctx.fillStyle='#ffffff';ctx.textBaseline='top';ctx.font='bold 52px sans-serif';let name=owner.who.name;while(ctx.measureText(name).width>1100&&name.length>1)name=name.slice(0,-2)+'…';ctx.fillText(name,42,28);ctx.font='30px sans-serif';ctx.fillText((owner.who.grade?owner.who.grade+'年级':'请核对年级')+' · '+owner.date,42,104);ctx.drawImage(image,(1200-photoWidth)/2,band,photoWidth,photoHeight);const blob=await new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('IMAGE_DECODE_FAILED')),'image/jpeg',.9));const filename=(owner.who.name+'_'+owner.date+'_'+(index+1)+'.jpg').replace(/[\\/:*?"<>|]/g,'_');return new File([blob],filename,{type:'image/jpeg'});
    }
    function update(){refreshTools();onChange();if(modal)renderModal();}
    function choosePhoto(camera){
      if(!ready||processing||!focus)return;const owner={s:focus.s,who:{...focus.who},date:focus.date},input=el('input');input.type='file';input.accept='image/*';input.hidden=true;if(camera)input.setAttribute('capture','environment');else input.multiple=true;input.setAttribute('aria-label',camera?'拍摄 '+owner.who.name+' 的照片':'选择 '+owner.who.name+' 的照片');document.body.append(input);
      input.oncancel=()=>input.remove();input.onchange=async()=>{const files=[...input.files];input.remove();if(!files.length)return;processing=true;update();let saved=0;
        try{for(const file of files){const blob=await compress(file),bytes=await bytesOf(blob),photo={id:globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random(),bytes,mime:blob.type||'image/jpeg',createdAt:new Date().toISOString()},record=await mutate(owner.who,owner.date,r=>({...r,photos:[...r.photos,photo]}));if(owner.date===workDate)records.set(record.key,record);if(focus&&keyFor(focus.who,focus.date)===record.key)focus.photoIndex=record.photos.length-1;saved++;}processing=false;update();message('已为 '+owner.who.name+' 保存 '+saved+' 张照片到本手机。');}
        catch(error){processing=false;update();message(error?.message==='IMAGE_DECODE_FAILED'?'这张照片无法读取，请重拍或改选 JPG、PNG 照片。':storageMessage(error));}
      };input.click();
    }
    function message(text){if(modal){const status=modal.querySelector('[data-photo-status]');if(status)status.textContent=text;}}
    async function copyText(s){if(!canCopy(s))return;const area=modal.querySelector('textarea');try{await navigator.clipboard.writeText(s.text);message(typeof navigator.share==='function'?'打卡文字已复制。分享或保存照片，到同一个家长群发照片并粘贴文字。':'打卡文字已复制。长按上方照片选“分享图片”，到微信发出后粘贴文字；没有分享选项时可保存照片。');}catch{area.hidden=false;area.focus();area.select();area.setSelectionRange(0,area.value.length);let copied=false;try{copied=document.execCommand('copy');}catch{}message(copied?'文字已复制，接着分享照片。':'文字已选中，请长按复制，然后分享照片。');}}
    function renderModal(){
      if(!modal||!focus)return;const owner=focus,record=records.get(keyFor(owner.who,owner.date)),s=owner.s,id=++prepareId;revoke(modalURLs);prepared=[];savedFiles=[];preparedImages=[];modal.replaceChildren();const body=el('div',null,'photo-dialog'),dock=el('div',null,'photo-send-dock'),dockInner=el('div',null,'photo-send-inner'),dockRow=el('div',null,'photo-send-row'),dockMark=el('div',null,'photo-send-mark'),management=el('details',null,'photo-management'),head=el('div',null,'photo-dialog-head'),back=el('button','返回名单');management.append(el('summary','管理照片与更多'));dockInner.append(dockRow,dockMark);dock.append(dockInner);back.disabled=processing;back.onclick=close;head.append(el('h2',owner.who.name),back);body.append(head,el('p',group(owner.who.grade)+' · '+owner.date,'photo-group'));
      if(storageError)body.append(el('p',storageError,'photo-warning'));const capture=el('div',null,'photo-actions'),camera=el('button','拍照'),album=el('button','从相册选');camera.disabled=album.disabled=processing||!ready||!s||!identifiable(s);camera.onclick=()=>choosePhoto(true);album.onclick=()=>choosePhoto(false);capture.append(camera,album);body.append(capture);const cover=el('img');cover.className='photo-cover';cover.alt=owner.who.name+'的照片预览';cover.hidden=true;body.append(cover,el('p',canCopy(s)?typeof navigator.share==='function'?'复制文字，再分享照片；到微信粘贴文字发出，回来标记已发。':'复制文字，再长按照片选“分享图片”发到微信；没有分享选项时可保存照片。发完回来标记已发。':'暂无打卡文字，请更新后再发送。','photo-guide'));
      owner.photoIndex=Math.max(0,Math.min(owner.photoIndex||0,(record?.photos.length||1)-1));
      const photoBar=el('div',null,'photo-preview-actions'),save=el('button','保存照片','photo-download'),remove=el('button','删除这张','photo-delete');save.disabled=true;remove.disabled=processing||!record?.photos.length;photoBar.hidden=!record?.photos.length;photoBar.append(save,remove);cover.before(photoBar);
      const photoNav=el('div',null,'photo-preview-nav'),previous=el('button','上一张'),counter=el('span'),next=el('button','下一张');previous.disabled=next.disabled=true;photoNav.hidden=(record?.photos.length||0)<2;photoNav.append(previous,counter,next);photoBar.before(photoNav);
      function selectPhoto(index){owner.photoIndex=index;counter.textContent='第 '+(index+1)+' / '+(record?.photos.length||0)+' 张';previous.disabled=processing||index===0;next.disabled=processing||index===(record?.photos.length||0)-1;if(preparedImages[index]){cover.src=preparedImages[index];cover.hidden=false;}else{cover.hidden=true;cover.removeAttribute('src');}cover.alt=owner.who.name+' 第'+(index+1)+'张照片预览';}
      previous.onclick=()=>selectPhoto(owner.photoIndex-1);next.onclick=()=>selectPhoto(owner.photoIndex+1);selectPhoto(owner.photoIndex);
      save.onclick=()=>{const file=savedFiles[owner.photoIndex];if(!file||processing)return;const a=el('a');a.href=url(file,modalURLs);a.download=file.name;a.target='_blank';a.rel='noopener';a.hidden=true;body.append(a);a.click();a.remove();message('已请求保存第'+(owner.photoIndex+1)+'张照片，请在相册或下载文件中确认；如未保存，可长按照片选择“保存图片”。');};
      remove.onclick=async()=>{if(processing)return;const index=owner.photoIndex,photo=record?.photos[index];if(!photo||!confirm('删除本手机中 '+owner.who.name+' 的第'+(index+1)+'张照片？'))return;processing=true;update();let failure;try{const latest=await mutate(owner.who,owner.date,r=>({...r,photos:r.photos.filter(p=>p.id!==photo.id)}));records.set(latest.key,latest);}catch(error){failure=error;}finally{processing=false;update();if(failure)message('删除失败，原照片仍保留，请重试。');}};
      const gallery=el('div',null,'photo-gallery');for(const [index,photo]of (record?.photos||[]).entries()){const image=el('img');image.alt=owner.who.name+' 第'+(index+1)+'张原照片';gallery.append(image);showPhoto(image,photo,modalURLs);}management.append(gallery);
      if(record?.photos?.length){const recover=el('button','尝试恢复本机照片');recover.disabled=processing;recover.onclick=async()=>{if(processing)return;processing=true;update();let failure,latest;try{const rows=await allForDate(owner.date),current=rows.find(r=>r.key===keyFor(owner.who,owner.date));if(!current)throw Error('PHOTO_DATA_UNREADABLE');latest=await migrate(current);records.set(latest.key,latest);}catch(error){failure=error;}finally{processing=false;update();message(failure||latest?.photos.some(p=>!p.bytes)?'原图暂时无法恢复，照片记录仍保留。若相册里有原图，请点“从相册选”补选。':'已重新读取并保存照片，请检查图片是否显示正常。');}};management.append(recover);}
      const textCopy=el('button',canCopy(s)?'1 复制打卡文字':'暂无打卡文字','copy');textCopy.disabled=processing||!canCopy(s);textCopy.onclick=()=>copyText(s);dockRow.append(textCopy);const area=el('textarea');area.readOnly=true;area.hidden=true;area.value=currentText(s);area.setAttribute('aria-label','配套打卡文字：'+owner.who.name);body.append(area);
      if(!canCopy(s))body.append(el('p',data.date!==owner.date?'任务日期：'+data.date+'，请更新至 '+owner.date+' 后再发送。':s?s.status==='no-task'?'当天暂无任务。':s.status==='empty'?'暂无已完成任务，请更新后再发送。':'任务待核对，请更新后再发送。':'当前名单中找不到这名学生，请先核对姓名和班级。','photo-warning'));
      const share=el('button',typeof navigator.share==='function'?'2 分享照片':'2 长按照片分享','photo-share'),shareHint=el('p','正在准备照片……','stamp');let sharePending=false;share.disabled=true;share.onclick=()=>{if(!prepared.length||sharePending)return;if(typeof navigator.share!=='function'){lastShare={at:new Date().toISOString(),status:'longpress-guidance',method:'image-context-menu'};message(canCopy(s)?'请长按上方带姓名条的照片 → 分享图片 → 微信，发送后粘贴打卡文字。没有分享选项时，点“保存照片”。':'暂无打卡文字，请更新后再发送。');cover.scrollIntoView({block:'center',behavior:'auto'});return;}const files=prepared.length>1&&!supportsShare(prepared)&&supportsShare([prepared[owner.photoIndex]])?[prepared[owner.photoIndex]]:prepared;sendFiles(files);};shareHint.hidden=true;dockRow.append(share);management.append(shareHint);
      function sendFiles(files){
        if(sharePending)return;const diagnostic={at:new Date().toISOString(),status:'pending',activation:navigator.userActivation?.isActive??null,count:files.length};lastShare=diagnostic;sharePending=true;share.disabled=true;shareHint.textContent='正在打开手机分享菜单……';
        function failed(error){if(id!==prepareId)return;diagnostic.status='failed';diagnostic.errorName=String(error?.name||'ShareError');let detail=String(error?.message||'').slice(0,600);for(const f of files)detail=detail.split(f.name).join('[photo]');detail=detail.split(owner.who.name).join('[student]');diagnostic.errorMessage=detail;sharePending=false;share.disabled=false;shareHint.textContent='分享未完成。';message(error?.name==='AbortError'?'未完成分享。照片已保留，需要时可点“保存照片”。':'分享未成功。需要时可点“保存照片”后到微信发送。');}
        try{const result=navigator.share({files});if(!result||typeof result.then!=='function'){failed({name:'NonStandardShareAPI',message:'Browser did not return a share promise'});return;}result.then(()=>{if(id!==prepareId)return;diagnostic.status='resolved';sharePending=false;share.disabled=false;shareHint.textContent='照片已交给手机分享菜单，请核对接收人后发送。';message('照片已交给手机分享菜单。请确认发到 '+group(owner.who.grade)+'，再粘贴打卡文字；网站不会自动标记已发送。');},failed);}catch(error){failed(error);}
      }
      function shareReport(){function capability(files){try{return typeof navigator.canShare==='function'?navigator.canShare({files}):null;}catch(error){return {errorName:String(error?.name||'Error')};}}return {type:'彩石照片直接分享检测',version:'2026-12-31-photo29',browser:navigator.userAgent,secureContext:globalThis.isSecureContext,shareAPI:typeof navigator.share,canShareAPI:typeof navigator.canShare,files:prepared.map(f=>({type:f.type,size:f.size})),canShareAll:capability(prepared),canShareOne:prepared.length?capability([prepared[0]]):null,lastAttempt:lastShare};}
      const detection=el('details'),detectionTitle=el('summary','分享失败？复制检测结果'),detectionCopy=el('button','复制分享检测结果'),detectionText=el('textarea');detectionText.hidden=true;detectionText.readOnly=true;detectionText.setAttribute('aria-label','直接分享检测结果');detectionCopy.onclick=async()=>{detectionText.value=JSON.stringify(shareReport(),null,2);try{await navigator.clipboard.writeText(detectionText.value);message('分享检测结果已复制，请粘贴到聊天里。');}catch{detection.open=true;detectionText.hidden=false;detectionText.focus();detectionText.select();detectionText.setSelectionRange(0,detectionText.value.length);let copied=false;try{copied=document.execCommand('copy');}catch{}message(copied?'分享检测结果已复制，请粘贴到聊天里。':'检测结果已选中，请长按复制，再粘贴到聊天里。');}};detection.append(detectionTitle,el('p','检测结果不包含学生姓名、照片内容和令牌，可复制给我排查。','stamp'),detectionCopy,detectionText);management.append(detection);
      const mark=el('button','3 标记已发','photo-mark-sent');mark.title='我已发完照片和文字，标记已发';mark.disabled=true;mark.onclick=async()=>{processing=true;let failure;try{const latest=await mutate(owner.who,owner.date,r=>({...r,sent:{at:new Date().toISOString(),text:currentText(s),photoIds:record.photos.map(p=>p.id)}}));records.set(latest.key,latest);}catch(error){failure=error;}finally{processing=false;update();message(failure?storageMessage(failure):'已由你手动标记发送。文字以后有更新，会重新列入待发。');}};mark.hidden=state(record,s)==='sent';dockMark.append(mark);
      if(record?.sent){const undo=el('button','取消已发，改为待发');undo.disabled=processing;undo.onclick=async()=>{if(processing)return;processing=true;update();let failure;try{const latest=await mutate(owner.who,owner.date,r=>({...r,sent:null}));records.set(latest.key,latest);}catch(error){failure=error;}finally{processing=false;update();message(failure?'取消失败，原标记未更改。请重试。':'已取消发送标记，重新列入待发列表。照片和打卡文字都保留；微信群中的消息不会撤回。');}};if(state(record,s)==='sent')dockMark.append(undo);else management.append(undo);}
      const status=el('p',processing?'正在保存，请稍等……':record?.photos?.length?'正在准备照片……':'还没有照片。先拍照或从相册选择。','stamp');status.dataset.photoStatus='';status.setAttribute('role','status');dockInner.append(status);body.append(management);modal.append(body,dock);
      if(record?.photos?.length&&!processing)(async()=>{try{const files=[],images=[];for(const [index,photo]of record.photos.entries()){const file=await marked(photo,owner,index);files.push(file);images.push(await dataURL(file));}if(!modal||id!==prepareId)return;prepared=files;savedFiles=files;preparedImages=images;selectPhoto(owner.photoIndex);share.disabled=save.disabled=mark.disabled=false;const direct=typeof navigator.share==='function';share.textContent=direct?'2 分享照片':'2 长按照片分享';shareHint.textContent=direct?'可以直接分享；分享失败时可保存照片后发送。':'请长按照片选择“分享图片”后到微信发送；没有分享选项时可保存照片。';if(status.textContent==='正在准备照片……')status.textContent=!canCopy(s)?'照片已准备好，请更新打卡文字后再发送。':direct?'照片已准备好。先复制文字，再分享或保存照片。':'照片已准备好。先复制文字，再长按照片选“分享图片”；也可保存照片后发送。';}catch{if(id===prepareId&&status.textContent==='正在准备照片……')status.textContent='照片暂时无法读取。请点“尝试恢复本机照片”；记录未删除，仍失败可从相册补选。';}})();
    }
    refreshTools();load();return {beforeRender,visible,decorate};
  }
  return {install};
});

/* Optional GitHub publication. Official classroom requests remain read-only. */
(function(root,factory){
  const api=factory(typeof module==='object'&&module.exports?require('./core.js'):root.ShunshiPhoneCompletionCore,typeof module==='object'&&module.exports?require('./photo-tools.js'):root.ShunshiTeacherPhotos);
  if(typeof module==='object'&&module.exports)module.exports=api;else root.ShunshiCompletionPublisher=api;
})(globalThis,function(C,Photos){
  'use strict';
  const TEACHER_URL='https://wuyou3363-stack.github.io/student-checkin-test/photo/',API='https://api.github.com/repos/wuyou3363-stack/student-checkin-test/contents/photo/index.html',DATA_ID='ss-completion-public-data';
  const check=(ok,code)=>{if(!ok)throw Error(code);},iso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v)),integer=v=>Number.isSafeInteger(v)&&v>=0;
  const labels={ok:'已完成任务可复制',empty:'暂无已完成任务','no-task':'当天暂无任务',review:'任务或身份待核对，暂不能复制','no-record':'未查到该日期记录，请联系老师核对',error:'本次读取失败，请联系老师重新读取',changed:'任务有变化，请联系老师重新读取',identity:'学生身份待核对，暂不能复制'};
  function snapshot(batch,scopes,now=new Date().toISOString()){
    check(batch&&batch.finalVerified&&!batch.running&&!batch.stopped&&!batch.error&&batch.read===batch.total,'PUBLISH_NOT_VERIFIED');
    check(Array.isArray(scopes)&&scopes.length>0&&Array.isArray(batch.classes)&&scopes.length===batch.classes.length&&scopes.every(s=>batch.classes.some(c=>c.key===s.key&&c.finalVerified&&c.total!==null)),'PUBLISH_ALL_CLASSES_REQUIRED');
    check(C.validDate(batch.date)&&iso(now)&&iso(batch.finishedAt)&&batch.total===batch.entries.length,'PUBLISH_SNAPSHOT_INVALID');
    for(const c of batch.classes)check(c.total===batch.entries.filter(e=>e.classKey===c.key).length,'PUBLISH_SNAPSHOT_INVALID');
    const visible=C.teacherEntries(batch);
    const classes=scopes.map(s=>({name:String(s.label||'').trim(),total:visible.filter(e=>e.classKey===s.key).length}));
    const students=visible.map(e=>{
      const classIndex=scopes.findIndex(s=>s.key===e.classKey);check(classIndex>=0&&Object.hasOwn(labels,e.status),'PUBLISH_SNAPSHOT_INVALID');
      let status=e.duplicateName||e.duplicateAccount?'review':e.status,completed=null,total=null,checkedAt=null,text='';
      if(e.result){
        const r=e.result;check(r.name===e.b.name&&r.date===batch.date&&iso(r.finishedAt)&&Array.isArray(r.tasks)&&r.total===r.tasks.length&&r.completed===r.tasks.filter(t=>t.complete).length,'PUBLISH_SNAPSHOT_INVALID');
        const formatted=C.format(e.b.name,r.tasks);check(formatted.text===r.text&&C.stable(formatted.unknown)===C.stable(r.unknown),'PUBLISH_SNAPSHOT_INVALID');
        completed=r.completed;total=r.total;checkedAt=r.finishedAt;
        if(!e.duplicateName&&!e.duplicateAccount){status=r.unknown.length?'review':r.completed?'ok':'empty';if(status==='ok')text=formatted.text;}
      }else check(!['ok','review'].includes(e.status),'PUBLISH_SNAPSHOT_INVALID');
      return {name:e.b.name||e.displayName,grade:C.gradeOf(e.b.name),classIndex,status,completed,total,checkedAt,text};
    });
    return validate({type:'shunshi-completed-checkin',version:1,date:batch.date,publishedAt:now,readFinishedAt:batch.finishedAt,classes,students});
  }
  function validate(value){
    check(value?.type==='shunshi-completed-checkin'&&value.version===1&&C.validDate(value.date)&&iso(value.publishedAt)&&iso(value.readFinishedAt)&&Array.isArray(value.classes)&&value.classes.length>0&&Array.isArray(value.students),'PUBLISH_SNAPSHOT_INVALID');
    const classes=value.classes.map(c=>{check(typeof c.name==='string'&&c.name.trim()&&c.name.length<=240&&integer(c.total),'PUBLISH_SNAPSHOT_INVALID');return {name:c.name,total:c.total};});
    const students=value.students.map(s=>{
      check(typeof s.name==='string'&&s.name.trim()&&s.name.length<=160&&Number.isInteger(s.grade)&&s.grade>=0&&s.grade<=9&&integer(s.classIndex)&&s.classIndex<classes.length&&Object.hasOwn(labels,s.status)&&typeof s.text==='string'&&s.text.length<30000,'PUBLISH_SNAPSHOT_INVALID');
      check(s.completed===null&&s.total===null||integer(s.completed)&&integer(s.total)&&s.completed<=s.total,'PUBLISH_SNAPSHOT_INVALID');
      check(s.checkedAt===null||iso(s.checkedAt),'PUBLISH_SNAPSHOT_INVALID');
      if(s.status==='ok')check(s.completed>0&&s.checkedAt&&s.text.startsWith(s.name+'\n')&&s.text.endsWith('继续加油[加油][加油][加油]'),'PUBLISH_SNAPSHOT_INVALID');else check(s.text==='','PUBLISH_SNAPSHOT_INVALID');
      return {name:s.name,grade:s.grade,classIndex:s.classIndex,status:s.status,completed:s.completed,total:s.total,checkedAt:s.checkedAt,text:s.text};
    });
    check(classes.every((c,i)=>c.total===students.filter(s=>s.classIndex===i).length),'PUBLISH_SNAPSHOT_INVALID');
    check(value.ready!==false||students.length===0,'PUBLISH_SNAPSHOT_INVALID');
    return {type:value.type,version:1,ready:value.ready!==false,date:value.date,publishedAt:value.publishedAt,readFinishedAt:value.readFinishedAt,classes,students};
  }
  // Runs inside the generated teacher page; no classroom account or token exists here.
  function teacherApp(){
    'use strict';
    const data=JSON.parse(document.getElementById('ss-completion-public-data').textContent),$=id=>document.getElementById(id),el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
    let grade='all',classIndex='all';const stamp=v=>new Date(v).toLocaleString('zh-CN',{hour12:false}),statusLabels={empty:'暂无已完成任务','no-task':'当天暂无任务',review:'任务或身份待核对，暂不能复制','no-record':'未查到该日期记录，请联系老师核对',error:'本次读取失败，请联系老师重新读取',changed:'任务有变化，请联系老师重新读取',identity:'学生身份待核对，暂不能复制'};
    const dataTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(data.readFinishedAt));
    $('snapshot').textContent=data.ready?'数据日期：'+data.date+' '+dataTime:'尚未发布学生名单';
    $('published').textContent='发布更新：'+stamp(data.publishedAt);$('data-details').title=$('published').textContent;$('rosterSummary').textContent='完整名单：'+data.students.length+' 名学生 · '+data.classes.length+' 个班级。';
    const dateParts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),datePart=k=>dateParts.find(p=>p.type===k).value,today=datePart('year')+'-'+datePart('month')+'-'+datePart('day');$('data-freshness').textContent=data.ready?(data.date===today?'已更新至今日':'不是今日数据，请核对'):'尚未发布学生名单';$('data-freshness').className=data.ready&&data.date===today?'data-current':'data-stale';
    data.classes.forEach((c,i)=>{const option=el('option',c.name);option.value=String(i);$('class').append(option);});
    let photos=null;photos=globalThis.ShunshiTeacherPhotos.install({data,onChange:()=>render()});
    function render(){
      photos?.beforeRender();document.body.classList.toggle('searching',!!$('search').value.trim());
      const query=$('search').value.trim().normalize('NFKC').toLocaleLowerCase(),available=data.students.filter(s=>classIndex==='all'||s.classIndex===classIndex),grades=['all',...new Set(available.map(s=>s.grade).sort((a,b)=>(a||99)-(b||99)))];
      if(!grades.includes(grade))grade='all';$('extraOptions').querySelector('summary').textContent=grade!=='all'||classIndex!=='all'?'更多选项（已筛选）':'更多选项';$('grades').replaceChildren();
      grades.forEach(g=>{const button=el('button',g==='all'?'全部年级':g?g+'年级':'未标年级','pill');button.setAttribute('aria-pressed',String(g===grade));button.onclick=()=>{grade=g;render();};$('grades').append(button);});
      const shown=available.filter(s=>(grade==='all'||s.grade===grade)&&s.name.normalize('NFKC').toLocaleLowerCase().includes(query)&&(!photos||photos.visible(s)));$('count').textContent='显示 '+shown.length+' 名学生';$('cards').replaceChildren();
      for(const s of shown){
        const card=el('article',null,'card'),head=el('div',null,'head');head.append(el('h2',s.name),el('span',s.grade?s.grade+'年级':'未标年级','tag'));card.append(head,el('p',data.classes[s.classIndex].name,'class-name'));photos?.decorate(s,card);
        const info=el('details',null,'completion-details'),summary=el('summary',s.total!==null?'今日完成 · '+s.completed+' / '+s.total+' 项':'今日完成情况');info.append(summary,el('p',s.checkedAt?'核对时间：'+stamp(s.checkedAt):'任务日期：'+data.date,'stamp'));card.append(info);
        if(s.status==='ok'){
          const lines=s.text.split('\n'),book=el('div',lines[1]||'','book'),body=el('div',null,'tasks');info.append(book,body);
          for(const line of lines.slice(2,-1)){body.append(el('div',line,/^U\d/i.test(line)?'unit':'task'));}

        }else card.append(el('p',s.status==='review'&&s.completed>0?'请老师核对任务和姓名，用新版书签重新读取并发布。':statusLabels[s.status]||'暂不能复制','note'));
        $('cards').append(card);
      }
      if(!shown.length)$('cards').append(el('p','没有找到符合条件的学生，请核对姓名、年级或班级。','empty'));
    }
    $('search').oninput=render;$('search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('search').blur();}};$('class').onchange=()=>{classIndex=$('class').value==='all'?'all':Number($('class').value);render();};$('resetFilters').onclick=()=>{grade='all';classIndex='all';$('class').value='all';render();};$('refresh').onclick=()=>location.replace(location.pathname+'?refresh='+Date.now());render();
  }
  function page(input){
    const data=validate(input),json=JSON.stringify(data).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>彩石拍照打卡 · 照片文字分开发</title><style>'+(teacherCSS+photoCSS+compactCSS)+'</style></head><body><header><div class="wrap"><h1>彩石拍照打卡</h1><p>确认姓名再拍照 · 照片和文字分开发送</p></div></header><main class="wrap"><div class="panel search-panel"><div class="search-heading"><label for="search">搜索学生姓名</label><button id="refresh" class="pill">刷新最新数据</button></div><input id="search" type="search" placeholder="输入学生姓名" autocomplete="off"><p id="data-details" class="photo-note"><span id="snapshot"></span> · <span id="data-freshness"></span></p><div id="photo-tools"></div><details id="extraOptions" class="secondary-options"><summary>更多选项</summary><p id="published" class="stamp"></p><p id="rosterSummary" class="stamp"></p><div id="photo-options"></div><details id="extraFilters" class="secondary-options"><summary>班级、年级筛选</summary><div class="filters"><label for="class">班级</label><select id="class"><option value="all">全部班级</option></select><button id="resetFilters" class="pill">清除筛选</button></div><div id="grades" class="grades" aria-label="按年级分类"></div></details></details><p id="count"></p></div><div id="cards" class="cards"></div><noscript>请用 Safari 或系统浏览器打开本网址。</noscript><footer>仅显示最近一次发布时核对的完成情况，后续变化需由老师重新读取并发布。</footer></main><script type="application/json" id="'+DATA_ID+'">'+json+'</script><script>globalThis.ShunshiTeacherPhotos={install:'+Photos.install.toString()+'};('+teacherApp.toString()+')();</script></body></html>';
  }
  const teacherCSS=`:root{font:16px/1.65 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;color:#243d4b;background:#f2f9fc}*{box-sizing:border-box}body{margin:0;padding-bottom:env(safe-area-inset-bottom)}header{background:linear-gradient(120deg,#0e86b3,#1499aa);color:#fff;padding:30px 16px 54px}h1{font-size:27px;line-height:1.4;margin:0 0 12px}header p{margin:7px 0}.wrap{max-width:1150px;margin:auto}main.wrap{padding:0 14px;margin-top:-25px}.panel{background:#fff;border:1px solid #dbeaf0;border-radius:20px;padding:20px;margin-bottom:20px}input,select,button,textarea{font:inherit;max-width:100%}input,select,textarea{color:#243d4b;background:#fff;border:1px solid #c8dfe9;border-radius:10px;padding:11px;min-width:0}input{width:100%;margin-top:6px;font-size:18px}label{font-weight:600}button{cursor:pointer;min-height:44px;border:1px solid #cfe4ee;border-radius:24px;background:#fff;color:#087da9;padding:9px 15px}.filters,.grades{display:flex;align-items:center;flex-wrap:wrap;gap:9px;margin-top:14px}.filters select{flex:1}.grades button[aria-pressed=true]{background:#087da9;color:#fff}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr));gap:20px}.card{background:#fff;border:1px solid #dbeaf0;border-radius:24px;padding:26px;min-width:0;overflow-wrap:anywhere}.head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}.head h2{font-size:26px;line-height:1.4;margin:0}.tag{background:#e9f6fc;border-radius:9px;color:#087da9;font-size:14px;padding:5px 10px;white-space:nowrap}.class-name{font-size:14px;color:#617e8c;margin:8px 0}.completion{color:#247da2;margin:8px 0}.completion-details{border-top:1px solid #dbeaf0;margin-top:12px;padding-top:4px}.completion-details>summary{font-size:15px;color:#087da9;font-weight:600;min-height:44px}.completion-details>.stamp{margin:5px 0 9px}.stamp,footer{color:#5e7b89;font-size:14px}.book{font-size:21px;font-weight:700;color:#247da2;margin:16px 0 10px}.unit{font-size:18px;font-weight:700;color:#087da9;margin-top:18px;padding-bottom:6px;border-bottom:1px solid #e0edf3}.task{padding:7px 11px;margin:8px 5px 0 0;display:inline-block;background:#eef8fc;border-radius:10px;color:#4d7081}.copy{border-color:#087da9;color:#087da9;background:#fff;border-radius:13px;width:100%;margin:22px 0 8px}.copy:active{background:#e8f6fc}details summary{color:#5c7a89;cursor:pointer;padding:8px 0}textarea{display:block;width:100%;min-height:300px;line-height:1.7}.note{padding:14px;background:#eef8fc;border-radius:12px}.empty{padding:26px;text-align:center;background:#fff;border-radius:15px}footer{padding:24px 4px}button:focus-visible,input:focus,select:focus,textarea:focus{outline:2px solid #1281ad;outline-offset:2px}@media(max-width:500px){h1{font-size:25px}.card{padding:22px}.head h2{font-size:25px}.filters label{width:100%}.filters select{min-width:100%}}`;
  const photoCSS=`[hidden]{display:none!important}button:disabled{opacity:.45;cursor:default}.photo-title{font-size:20px;margin:0}.photo-note{background:#eaf7fc;padding:12px;border-radius:10px;color:#4c7387}.photo-warning{color:#8a5b24;background:#fff5e8;padding:11px;border-radius:10px}.photo-state{font-size:14px;color:#247da2}.photo-card{margin-top:16px;border-top:1px solid #e0edf3;padding-top:12px}.photo-thumb{width:76px;height:88px;object-fit:cover;border-radius:9px;display:block;margin-bottom:9px}.photo-open{width:100%;border-color:#087da9;border-radius:12px}#photo-tools input[type=date]{display:block;font-size:16px;max-width:240px}.photo-modal{position:fixed;inset:0;z-index:1000;background:#f1f9fc;overflow:auto;padding:12px 14px calc(25px + env(safe-area-inset-bottom));-webkit-overflow-scrolling:touch}.photo-dialog{max-width:700px;margin:auto}.photo-dialog-head{position:sticky;top:-12px;background:#f1f9fc;display:flex;justify-content:space-between;gap:14px;align-items:center;padding:16px 0;z-index:1}.photo-dialog h2{font-size:25px;margin:0;overflow-wrap:anywhere}.photo-dialog-head button{flex-shrink:0}.photo-group{font-size:18px;color:#087da9;font-weight:700}.photo-actions{display:flex;gap:12px;margin:15px 0}.photo-actions button{flex:1;border-radius:12px;background:#087da9;color:#fff}.photo-gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}.photo-gallery img{width:100%;max-height:280px;object-fit:contain;border-radius:12px;background:white}.photo-gallery button{width:100%;font-size:14px}.photo-dialog>.photo-share,.photo-dialog>button{width:100%;margin:9px 0;border-radius:12px}.photo-share{background:#087da9;color:white}.photo-dialog textarea{min-height:240px}`;
  const compactCSS="header{padding:20px 16px 38px}header h1{font-size:25px;margin-bottom:7px}header .wrap>p:first-of-type{display:none}header p{font-size:14px}.panel{padding:16px;margin-bottom:14px;border-radius:18px}.search-heading{display:flex;align-items:center;justify-content:space-between;gap:10px}.search-heading button{font-size:14px;padding:7px 13px}#search{margin:10px 0 6px}.secondary-options{font-size:14px}.secondary-options summary{padding:7px 0}#count{font-size:14px;margin:5px 0;color:#5e7b89}#photo-tools>.grades{margin-top:0;gap:6px;flex-wrap:nowrap}#photo-tools>.grades .pill{display:inline-flex;align-items:center;justify-content:center;gap:4px;padding:8px 7px;white-space:nowrap;font-size:clamp(12px,3.7vw,14px);min-width:0}.photo-count{font-size:11px;line-height:1.4;font-weight:600;min-width:18px;padding:1px 3px;border-radius:10px;background:#dceff8;color:#087da9}#photo-tools .pill[aria-pressed=true] .photo-count{background:#ffffff33;color:#fff}#photo-tools .photo-note{font-size:13px;padding:8px;margin:9px 0}.photo-tools-more{font-size:14px}.photo-tools-more p{margin:8px 0}.photo-card{margin-top:8px;padding-top:8px}.photo-state{margin:7px 0}.photo-modal{display:flex;flex-direction:column;overflow:hidden;padding:0;height:100%;height:100dvh;bottom:auto}.photo-modal>.photo-dialog{flex:1 1 auto;min-height:0;width:100%;margin:0 auto;padding:0 14px 20px;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}.photo-dialog-head{top:0;padding:12px 0}.photo-dialog-head h2{font-size:24px}.photo-group{font-size:15px;margin:0 0 10px}.photo-actions{margin:10px 0;gap:9px}.photo-actions button{min-height:44px;padding:8px}.photo-cover{display:block;width:100%;max-height:min(260px,calc(100dvh - 410px));object-fit:contain;background:#fff;border-radius:14px;margin:12px 0}.photo-preview-actions{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin:8px 0}.photo-preview-actions button{min-height:44px;border-radius:11px;padding:8px;font-size:16px}.photo-download{background:#087da9;color:white;border-color:#087da9}.photo-delete{color:#a34236;border-color:#e5c7c1}.photo-preview-nav{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:14px;margin:8px 0}.photo-preview-nav button{padding:5px 12px;min-height:38px}.searching header,.searching #extraOptions,.searching #count{display:none}.searching main.wrap{margin-top:10px}.searching .search-panel{padding:12px;margin-bottom:8px}.data-current{color:inherit;font-weight:400}.data-stale{color:#925520;font-weight:400}.photo-guide{padding:9px 11px;background:#e8f6fc;border-radius:10px;font-size:14px;color:#4b7287;line-height:1.6}.photo-management{margin:12px 0;font-size:14px}.photo-management>button{width:100%;margin:7px 0}.photo-management .photo-gallery{grid-template-columns:repeat(auto-fit,minmax(110px,1fr))}.photo-warning{padding:9px;font-size:14px;margin:10px 0}.photo-send-dock{position:relative;flex:0 0 auto;z-index:4;background:#fff;border-top:1px solid #dbeaf0;padding:10px 14px calc(8px + env(safe-area-inset-bottom));box-shadow:0 -4px 18px #243d4b0d}.photo-send-inner{max-width:700px;margin:auto}.photo-send-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}.photo-send-dock button{min-height:44px;margin:0;width:100%;padding:9px 7px;border-radius:11px;font-size:16px;line-height:1.3}.photo-send-row .copy{border-color:#087da9;background:#fff;color:#087da9}.photo-send-row .photo-share{border-color:#98cbdf;background:#dceff8;color:#087da9}.photo-mark-sent{border-color:#087da9;background:#087da9;color:#fff}.photo-send-mark{margin-top:8px;display:grid;grid-template-columns:1fr 1fr;gap:10px}.photo-send-mark button:not(.photo-mark-sent){grid-column:1/-1}.photo-send-dock [data-photo-status]{display:block;font-size:14px;margin:6px 0 0;line-height:1.5;color:#607d8b;white-space:normal;overflow-wrap:anywhere;overflow:visible}details:not([open])>textarea{display:none}@media(max-width:500px){.card{padding:18px}.search-panel{padding:16px}.photo-dialog-head button{font-size:14px;padding:8px 12px}.photo-send-dock{padding-left:12px;padding-right:12px}}";
  function base64(text){let binary='';const bytes=new TextEncoder().encode(text);for(let n=0;n<bytes.length;n+=8192)binary+=String.fromCharCode(...bytes.subarray(n,n+8192));return btoa(binary);}
  async function publish({fetcher,token,data,signal,onProgress=()=>{}}){
    check(typeof token==='string'&&token.trim()&&!/\s/.test(token.trim()),'PUBLISH_TOKEN_REQUIRED');const html=page(data);check(new TextEncoder().encode(html).length<900000,'PUBLISH_PAGE_TOO_LARGE');
    const headers={'Authorization':'Bearer '+token.trim(),'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2026-03-10'};
    async function request(method,body){
      check(!signal?.aborted,'PUBLISH_CANCELLED');const controller=new AbortController(),abort=()=>controller.abort(),timer=setTimeout(abort,method==='PUT'?45000:25000);signal?.addEventListener('abort',abort,{once:true});let response;
      try{
        try{response=await fetcher(API+(method==='GET'?'?ref=main':''),{method,mode:'cors',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',headers:{...headers,...(body?{'Content-Type':'application/json'}:{})},signal:controller.signal,...(body?{body:JSON.stringify(body)}:{})});}catch{throw Error(method==='PUT'?'PUBLISH_UNCERTAIN':signal?.aborted?'PUBLISH_CANCELLED':'PUBLISH_NETWORK');}
        if(method==='PUT'&&response.status>=500)throw Error('PUBLISH_UNCERTAIN');check(response.ok,'PUBLISH_HTTP_'+response.status);let value;try{value=await response.json();}catch{throw Error(method==='PUT'?'PUBLISH_UNCERTAIN':'PUBLISH_RESPONSE_UNKNOWN');}return value;
      }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
    }
    onProgress('正在读取原打卡网站版本……');const old=await request('GET');check(old?.type==='file'&&old.path==='photo/index.html'&&/^[a-f0-9]{40}$/.test(old.sha),'PUBLISH_RESPONSE_UNKNOWN');
    onProgress('正在提交本次完成情况……');const result=await request('PUT',{message:'手机更新学生完成情况 '+data.date,content:base64(html),sha:old.sha,branch:'main'});
    check(/^[a-f0-9]{40}$/.test(result?.commit?.sha)&&/^[a-f0-9]{40}$/.test(result?.content?.sha),'PUBLISH_UNCERTAIN');return {url:TEACHER_URL,commit:result.commit.sha,date:data.date,students:data.students.length};
  }
  function message(error){const code=error?.message||String(error);if(code==='PUBLISH_HTTP_401')return '令牌无效或已过期，请填写可用的 GitHub 令牌。';if(code==='PUBLISH_HTTP_403'||code==='PUBLISH_HTTP_404')return '无法更新原打卡网站。请确认令牌已授权 student-checkin-test 仓库，且 Contents 为读写权限。';if(code==='PUBLISH_HTTP_409')return '网站刚被另一次更新修改，本次未覆盖。请重新点击发布。';return {PUBLISH_NOT_VERIFIED:'请先读完全部学生并完成名单核验，再发布。',PUBLISH_ALL_CLASSES_REQUIRED:'发布给老师前，请选择“全部班级”重新读取，以保留所有班级的学生。',PUBLISH_SNAPSHOT_INVALID:'本次结果未通过发布核对，请重新读取后再试。',PUBLISH_TOKEN_REQUIRED:'请在下面填写 GitHub 令牌，不要发到聊天中。',PUBLISH_CANCELLED:'已取消发布。',PUBLISH_NETWORK:'未能连接 GitHub，请检查手机网络后再试。',PUBLISH_UNCERTAIN:'提交结果尚未确认。请先打开老师网站核对更新时间，再决定是否重试。',PUBLISH_PAGE_TOO_LARGE:'本次网页内容过大，已停止发布。',PUBLISH_RESPONSE_UNKNOWN:'网站版本信息无法核对，已停止发布。'}[code]||'发布未完成，请稍后重试。';}
  return {TEACHER_URL,API,labels,snapshot,validate,page,base64,publish,message};
});

(function(){
  'use strict';
  const C=globalThis.ShunshiPhoneCompletionCore,P=globalThis.ShunshiCompletionPublisher,KEY='__shunshiPhoneCompletionPhoto',LEGACY='__shunshiPhoneCompletionTest';
  if(location.origin!==C.ORIGIN){alert('请先打开顺势后台的每日任务页面，再点查询助手书签。');return;}
  if(globalThis[KEY]?.host?.isConnected){globalThis[KEY].focus();return;}
  if(globalThis[LEGACY]?.host?.isConnected){alert('请先返回原页，再打开新的拍照版书签。');return;}const legacyGuard={focus:()=>alert('请先在拍照版点返回原页，再打开原打卡书签。')};
  const host=document.createElement('div');host.id='shunshi-phone-completion-photo';
  host.style.cssText='all:initial;position:fixed;inset:0;z-index:2147483647;display:block;background:#f3f7f4;color:#203c31;';
  const shadow=host.attachShadow({mode:'open'}),oldViewport=document.querySelector('meta[name=viewport]'),viewport=oldViewport||document.createElement('meta'),oldContent=viewport.getAttribute('content');
  if(!oldViewport){viewport.name='viewport';document.head.append(viewport);}viewport.content='width=device-width,initial-scale=1';
  const oldOverflow=document.documentElement.style.overflow;document.documentElement.style.overflow='hidden';
  shadow.innerHTML=`<style>
  :host{all:initial}*{box-sizing:border-box}section{font:16px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;color:#203c31;background:#f3f7f4;height:100vh;height:100dvh;overflow:auto;-webkit-overflow-scrolling:touch;padding:0 14px calc(24px + env(safe-area-inset-bottom));text-align:left;letter-spacing:normal}header{position:sticky;top:0;z-index:2;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 0;background:#f3f7f4}h1{font-size:21px;margin:0}h2{font-size:20px;margin:0 0 10px}h3{font-size:17px;margin:0 0 8px}.badge{font-size:12px;color:#177f55}button,input,select,textarea{font:inherit}button{border:1px solid #bfd9c9;background:#fff;color:#17774e;padding:11px 14px;border-radius:12px;cursor:pointer;min-height:44px}button.primary{color:white;background:#168250;border-color:#168250;width:100%;font-weight:650}button:disabled{opacity:.45;cursor:default}button:focus-visible,input:focus,select:focus,textarea:focus{outline:2px solid #389b70;outline-offset:2px}.card{background:#fff;border:1px solid #deebe3;border-radius:18px;padding:18px;margin:0 0 14px;min-width:0}p{margin:8px 0}.muted{font-size:14px;color:#61766c}.note{background:#edf6ef;border-radius:12px;padding:12px;color:#36644e;white-space:pre-wrap}.error{background:#fff1e7;color:#824612}label{display:block;margin:12px 0 5px;font-weight:600}input,select,textarea{color:#203c31;background:white;width:100%;min-width:0;border:1px solid #bfd7c7;border-radius:10px;padding:12px}textarea{min-height:240px;line-height:1.65;resize:vertical}#status{white-space:pre-wrap;margin-top:12px;overflow-wrap:anywhere}.student{width:100%;text-align:left;margin-top:8px;display:block}.student[aria-pressed=true]{border-color:#168250;background:#eaf6ee}.row{padding:12px 0;border-top:1px solid #e7eee9;overflow-wrap:anywhere}.row b{font-size:16px}.raw{font-size:13px;color:#63756b}.ok{color:#138451}.pending{color:#9b6525}.summary{font-size:25px;font-weight:750;color:#157b50}details summary{cursor:pointer;padding:8px 0;font-weight:650}.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}.actions button{flex:1;min-width:125px}[hidden]{display:none!important}.done{background:#ecf7ef}.stamp{font-size:13px;color:#647a6e;overflow-wrap:anywhere}.wrap{max-width:700px;margin:auto}
  .chips{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}.chips button{padding:8px 13px;border-radius:24px}.chips button[aria-pressed=true]{background:#168250;color:#fff}.smallhead{display:flex;justify-content:space-between;align-items:center;gap:10px}.grade{font-size:13px;color:#157d51;background:#eaf5ee;padding:4px 9px;border-radius:8px;white-space:nowrap}.name{font-size:20px;font-weight:750}.batchcard{margin:12px 0;padding:16px;background:#fff;border:1px solid #d9e8df;border-radius:16px;overflow-wrap:anywhere}.batchcard p{margin:6px 0}.batchcard textarea{min-height:200px}progress{width:100%;height:12px;accent-color:#168250;margin-top:12px}.stopping{color:#9b6525}.resulttop{scroll-margin-top:100px}.secondary{width:100%;margin-top:10px}#batchSummary,#batchProgress{white-space:pre-wrap}#singleFold{margin-top:18px;border-top:1px solid #e6eee8;padding-top:10px}
  </style><section role="dialog" aria-modal="true" aria-label="手机完成情况查询"><div class="wrap"><header><div><h1>完成情况查询</h1><span class="badge">拍照查询版 29 · 支持完整班级名单搜索</span></div><button id="close">返回原页</button></header>
  <div class="card"><p>选择“全部班级”一次读取所有班级的学生，再按年级查找；也可以只读一个班。打卡文字只包含实际已完成的任务。</p><p class="muted">结果保留在当前页面。每位学生都标明所属班级和核对时间；查看的是所选日期任务在查询时的完成状态。</p></div>
  <div class="card"><h2>① 选择班级和日期</h2><p id="source" class="muted"></p><label for="scope">顺势班级</label><select id="scope" aria-label="顺势班级"></select><label for="date">任务日期</label><input id="date" type="date"><p class="muted">读取全部名单，不受原表格分页或姓名搜索限制。读取期间请保持当前页面打开。</p><button id="readAll" class="primary" disabled>读取全部学生的完成情况</button><button id="stop" class="secondary" hidden>停止读取</button><progress id="progress" hidden max="1" value="0" aria-label="读取进度"></progress><p id="batchProgress" role="status" aria-live="polite"></p>
  <details id="singleFold"><summary>只查一名学生</summary><label for="search">查找学生</label><input id="search" placeholder="输入姓名" autocomplete="off"><p id="nameStatus" class="muted" role="status"></p><div id="students"></div><div class="actions"><button id="refreshNames">刷新完整名单</button><button id="reload">重新识别原页面班级</button></div><p id="selected" class="note"></p><button id="read" class="primary" disabled>读取这名学生的完成情况</button><div id="status" role="status" aria-live="polite"></div><button id="copyFailure" hidden>复制读取错误</button><textarea id="failureText" aria-label="读取错误信息" readonly hidden></textarea></details></div>
  <div class="card" id="renewalCard" hidden></div><div id="publishCard" class="card" hidden><h2>② 发布到老师打卡网站</h2><p id="publishSummary" class="note"></p><p class="muted">点击发布后，将本次全部班级的打卡摘要更新到新的拍照打卡网站。兼职只需打开网址搜索姓名，不需要登录顺势或填写令牌。</p><div class="actions"><button id="teacherPreview">预览老师页面</button><button id="copyTeacherLink">复制老师网址</button></div><label for="publishToken">你的 GitHub 令牌（仅发布时填写）</label><input id="publishToken" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="只在这里填写，不要发到聊天里"><p class="muted">使用原来授权 student-checkin-test 仓库的令牌，Contents 需为读写权限。令牌不保存，提交后清空。</p><button id="publishTeacher" class="primary" disabled>发布到老师打卡网站</button><p id="publishStatus" role="status" aria-live="polite" style="white-space:pre-wrap;overflow-wrap:anywhere"></p><a id="teacherLink" target="_blank" rel="noopener noreferrer">打开老师打卡网站</a></div>
  <div id="batchResult" class="card resulttop" hidden><h2>③ 按年级查看结果</h2><p id="batchSummary" class="note"></p><div id="grades" class="chips" aria-label="按年级分类"></div><label for="batchSearch">搜索学生姓名</label><input id="batchSearch" placeholder="输入姓名，找到后逐人复制" autocomplete="off"><p id="batchCount" class="muted"></p><div id="batchCards"></div></div>
  <div id="result" hidden></div><p class="muted">本助手在顺势后台只查询，不布课、不删除或重置学习。只有主动点击发布，才会将打卡摘要更新到老师网站。</p></div></section>`;
  document.documentElement.append(host);
  const $=id=>shadow.getElementById(id);let candidates=[],scopes=[],selected=null,busy=false,publishing=false,closed=false,run=0,controller=null,batch=null,batchScope=null,grade='all',previewURL=null;let nameLoading=false,namesReady=false,nameRun=0,nameController=null,nameLookupKey='',nameMessage='';const nameCache=new Map();
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),part=k=>parts.find(p=>p.type===k).value;$('date').value=part('year')+'-'+part('month')+'-'+part('day');
  function close(){closed=true;run++;controller?.abort();cancelNameLookup();$('publishToken').value='';if(previewURL)URL.revokeObjectURL(previewURL);host.remove();if(oldViewport){if(oldContent===null)viewport.removeAttribute('content');else viewport.setAttribute('content',oldContent);}else viewport.remove();document.documentElement.style.overflow=oldOverflow;delete globalThis[KEY];if(globalThis[LEGACY]===legacyGuard)delete globalThis[LEGACY];}
  globalThis[KEY]={host,version:'2026-12-31-photo29',focus:()=>shadow.querySelector('section').scrollTo(0,0)};$('close').onclick=close;if(!globalThis[LEGACY])globalThis[LEGACY]=legacyGuard;
  function windows(){const out=[],seen=new Set();function visit(w,depth){try{if(depth>4||seen.has(w)||w.location.origin!==C.ORIGIN)return;seen.add(w);out.push(w);for(let n=0;n<w.frames.length;n++)visit(w.frames[n],depth+1);}catch{}}visit(window,0);return out;}
  function locate(){
    cancelNameLookup();nameCache.clear();
    const found=new Map(),conflicts=new Set(),frames=windows().filter(w=>w.location.pathname.startsWith('/Plan/DayPlan'));
    for(const w of frames){
      const cache=w.layui?.table?.cache;if(!cache||typeof cache!=='object')continue;
      for(const rows of Object.values(cache)){if(!Array.isArray(rows))continue;for(const row of rows){try{const b=C.binding(row),key=b.classId+':'+b.deptId+':'+b.userId,old=found.get(key);if(old&&!C.sameStudent(old.b,b))conflicts.add(key);else found.set(key,{b,w});}catch{}}}
    }
    candidates=[...found].filter(([k])=>!conflicts.has(k)).map(([,v])=>v).sort((a,b)=>a.b.name.localeCompare(b.b.name,'zh-CN'));selected=null;scopes=[];
    const classSelects=w=>w.document.querySelectorAll('select[name=Class],select[lay-filter=Class],select[name=ClassId],select#ClassId');
    for(const c of candidates){const key=c.b.classId+':'+c.b.deptId;if(scopes.some(s=>s.key===key))continue;let label='';for(const select of classSelects(c.w)){const option=[...select.options].find(o=>o.value===c.b.classId);if(option?.textContent.trim())label=option.textContent.trim();}scopes.push({key,classId:c.b.classId,deptId:c.b.deptId,label:label||'当前班级（例：'+c.b.name+'）',anchor:c.b,w:c.w});}
    for(const w of frames){
      const local=candidates.filter(c=>c.w===w),depts=[...new Set(local.map(c=>c.b.deptId))];
      // Native DayPlan binds every Class option using the current deptId.
      // A visible student is needed only as a fallback for older page variants.
      const deptId=C.positive(w.deptId)?String(w.deptId):depts.length===1?depts[0]:'';
      if(!deptId)continue;
      for(const select of classSelects(w)){
        const options=[...select.options].filter(o=>C.positive(o.value)&&o.textContent.trim()&&!o.disabled&&!o.parentElement?.disabled);
        if(!C.positive(w.deptId)&&!options.some(o=>local.some(c=>c.b.classId===o.value&&c.b.deptId===deptId)))continue;
        for(const option of options){const classId=option.value,key=classId+':'+deptId,anchor=local.find(c=>c.b.classId===classId&&c.b.deptId===deptId)?.b||null,old=scopes.find(s=>s.key===key),value={key,classId,deptId,label:option.textContent.trim(),anchor,w};if(old)Object.assign(old,value);else scopes.push(value);}
      }
    }
    $('scope').replaceChildren();if(scopes.length!==1){const option=document.createElement('option');option.value=scopes.length?'all':'';option.textContent=scopes.length?'全部班级（一起读取）':'先在顺势每日任务中搜索一名学生';$('scope').append(option);}for(const s of scopes){const option=document.createElement('option');option.value=s.key;option.textContent=s.label;$('scope').append(option);}if(scopes.length===1)$('scope').value=scopes[0].key;else if(scopes.length>1)$('scope').value='all';
    $('source').textContent=scopes.length?'已识别 '+scopes.length+' 个顺势班级。默认全部一起读取，也可单独选一个班级。':'尚未识别到班级。请返回顺势“每日任务”，选好班级并等表格加载后，再打开助手。';
    $('search').value='';clearBatch();$('status').textContent='';render();if($('singleFold').open)loadFullNames();
  }
  function clearResult(){run++;$('result').hidden=true;$('result').replaceChildren();$('status').textContent='';$('copyFailure').hidden=true;$('failureText').hidden=true;$('failureText').value='';}
  function clearBatch(){clearResult();$('renewalCard').replaceChildren();$('renewalCard').hidden=true;renewalBatch=null;batch=null;batchScope=null;grade='all';$('batchResult').hidden=true;$('batchCards').replaceChildren();$('batchSearch').value='';$('batchProgress').textContent='';$('progress').hidden=true;$('publishCard').hidden=true;$('publishStatus').textContent='';$('publishToken').value='';if(previewURL){URL.revokeObjectURL(previewURL);previewURL=null;}}
    function cancelNameLookup(){nameRun++;nameController?.abort();nameController=null;nameLoading=false;namesReady=false;nameLookupKey='';nameMessage='';}
  async function loadFullNames(refresh=false){
    if(busy||closed)return;const chosen=scope();if(!chosen){nameMessage='请先在上方选择可识别的顺势班级。';render();return;}
    if(!refresh&&batch?.finalVerified&&!batch.error&&!batch.stopped&&batch.date===$('date').value){syncNames();render();return;}
    const active=chosen.classes||[chosen],key=active.map(g=>g.key).sort().join('|');if(nameLookupKey===key&&(nameLoading||namesReady&&!refresh))return;
    cancelNameLookup();const id=++nameRun;nameLookupKey=key;nameLoading=true;nameMessage='正在加载所选班级的完整名单……';selected=null;candidates=[];nameController=new AbortController();const signal=nameController.signal;render();
    try{
      const found=[];for(const g of active){let roster=!refresh&&nameCache.get(g.key);if(!roster){const client=C.makeClient(g.w.fetch.bind(g.w),C.ORIGIN,{signal});roster=await client.roster(g);if(closed||id!==nameRun)return;nameCache.set(g.key,roster);}for(const b of roster)if(b.name)found.push({b,w:g.w});}
      if(closed||id!==nameRun)return;
      const accountGroups=new Map(),nameGroups=new Map();for(const c of found){const a=c.b.deptId+':'+c.b.userId;accountGroups.set(a,(accountGroups.get(a)||0)+1);nameGroups.set(c.b.name,(nameGroups.get(c.b.name)||0)+1);}
      candidates=found.filter(c=>accountGroups.get(c.b.deptId+':'+c.b.userId)===1).map(c=>({...c,ambiguous:nameGroups.get(c.b.name)>1})).sort((a,b)=>a.b.name.localeCompare(b.b.name,'zh-CN'));
      namesReady=true;nameMessage='已加载 '+active.length+' 个班级、'+candidates.length+' 名学生，可直接搜索姓名。'+(candidates.some(c=>c.ambiguous)?' 同名账号请先读取全部学生，在“核对换号”中确认。':'')+(candidates.length<found.length?' 重复账号已暂时排除，请回原页面核对。':'');
    }catch(error){if(closed||id!==nameRun)return;nameMessage=signal.aborted?'已停止加载名单。':'完整名单未能加载：'+C.message(error);}
    finally{if(!closed&&id===nameRun){nameLoading=false;render();}}
  }

  const scope=()=>$('scope').value==='all'&&scopes.length>1?{key:'all',label:'全部班级（'+scopes.length+' 个）',classes:scopes.slice()}:scopes.find(s=>s.key===$('scope').value);
  const entrySource=entry=>batchScope?.classes?.find(s=>s.key===entry.classKey)||batchScope;
  function render(){
    const q=$('search').value.trim(),s=scope(),list=candidates.filter(c=>(!s||s.classes||c.b.classId===s.classId&&c.b.deptId===s.deptId)&&c.b.name.includes(q));$('students').replaceChildren();
    for(const c of list){const btn=document.createElement('button');btn.className='student';const label=s?.classes?scopes.find(x=>x.classId===c.b.classId&&x.deptId===c.b.deptId)?.label:'';btn.textContent=c.b.name+(label?' · '+label:'')+(c.ambiguous?'（同名，需核对）':'');btn.disabled=busy||nameLoading||c.ambiguous;btn.setAttribute('aria-pressed',String(selected===c));btn.onclick=()=>{clearResult();selected=c;render();};$('students').append(btn);}
    $('nameStatus').textContent=nameMessage+(namesReady&&q&&!list.length?'\n未找到该姓名，请核对文字或切换班级。':'');$('refreshNames').disabled=busy||nameLoading||!s;$('selected').textContent=selected?'已选择：'+selected.b.name+'\n任务日期：'+$('date').value:'请点选学生姓名';$('read').textContent=selected?.resolved?'查看本次核对结果':'读取这名学生的完成情况';$('read').disabled=busy||nameLoading||!selected||!!selected.ambiguous||!C.validDate($('date').value);$('readAll').disabled=busy||nameLoading||!s||!C.validDate($('date').value);$('scope').disabled=busy;$('date').disabled=busy;$('search').disabled=busy;$('reload').disabled=busy;$('stop').hidden=!busy||publishing;$('stop').disabled=!!controller?.signal.aborted;$('close').disabled=publishing;
  }
  $('search').oninput=()=>{render();if(!namesReady&&!nameLoading)loadFullNames();};$('singleFold').ontoggle=()=>{if($('singleFold').open)loadFullNames();};$('refreshNames').onclick=()=>loadFullNames(true);$('date').onchange=()=>{cancelNameLookup();selected=null;candidates=[];clearBatch();render();if($('singleFold').open)loadFullNames();};$('scope').onchange=()=>{cancelNameLookup();selected=null;candidates=[];clearBatch();render();if($('singleFold').open)loadFullNames();};$('reload').onclick=locate;
  function el(tag,text,cls){const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;}
  async function copy(text,button,area){try{await navigator.clipboard.writeText(text);button.textContent='已复制';}catch{const details=area.closest('details');if(details)details.open=true;area.focus();area.select();area.setSelectionRange(0,area.value.length);try{if(document.execCommand('copy'))button.textContent='已复制';else button.textContent='已选中，请长按复制';}catch{button.textContent='已选中，请长按复制';}}}
  function show(result,{fromBatch=false,copyAllowed=true}={}){
    const root=$('result');root.replaceChildren();root.hidden=false;
    const card=el('div',null,'card');card.style.scrollMarginTop='100px';if(fromBatch){const back=el('button','收起学生明细');back.onclick=()=>{$('result').hidden=true;$('result').replaceChildren();$('batchResult').scrollIntoView({block:'start'});};card.append(back);}card.append(el('h2',result.name),el('p','任务日期：'+result.date),el('p','已完成 '+result.completed+' / '+result.total+' 项','summary'),el('p','核对时间：'+new Date(result.finishedAt).toLocaleString('zh-CN',{hour12:false})+' · '+result.planCount+' 份任务记录','stamp'));
    if(result.summaryReconciled)card.append(el('p','历史汇总计数异常，已按两次一致的任务明细及最新班级列表核对完成数量。','note'));
    if(result.unknown.length){
      card.append(el('p','已读到 '+result.total+' 项任务，其中 '+result.unknown.length+' 项名称或分类需要核对。完成数量照常显示，打卡文字暂未生成。','note error'));
      const problem=el('details'),summary=el('summary','查看需要核对的 '+result.unknown.length+' 项任务');problem.open=true;problem.append(summary);
      const unknown=new Set(result.unknown);
      result.tasks.forEach((t,n)=>{if(!unknown.has(t.id))return;const row=el('div',null,'row');row.append(el('b','第 '+(n+1)+' 项 · '+(t.module||'项目名称未返回')+' · '+(t.complete?'已完成':'未完成')),el('p',[t.book,t.unit,t.type].filter(Boolean).join(' · ')||'名称信息未返回'),el('p',t.labelIssues?.length?'缺少：'+t.labelIssues.join('、'):'该类任务的打卡格式需要核对','pending'));problem.append(row);});
      card.append(problem);
      const debugText=JSON.stringify(C.diagnostics(result),null,2),debugDetails=el('details'),debugSummary=el('summary','核对信息（复制给我继续检查）'),area=el('textarea');area.readOnly=true;area.value=debugText;area.setAttribute('aria-label','任务字段核对信息');debugDetails.append(debugSummary,area);card.append(debugDetails);
      const btn=el('button','复制核对信息','primary');btn.style.marginTop='12px';btn.onclick=()=>{debugDetails.open=true;copy(debugText,btn,area);};card.append(btn,el('p','核对信息仅含姓名、日期和出错任务的名称字段，不含登录账号或令牌。','muted'));
    }
    else if(!copyAllowed)card.append(el('p','本次名单中有同名或重复账号记录，请先在顺势原页面核对身份，再复制打卡内容。','note error'));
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
      for(const t of rows){const row=el('div',null,'row');row.append(el('b',(t.module||'项目名称未返回')+' · '+(t.unit||(t.postTest?t.type:'单元名称未返回'))),el('div',[t.type||'学习类型未返回',t.category].filter(Boolean).join(' · ')),el('div',t.book+(t.version?' · '+t.version:''),'raw'),el('div',t.postTest?'原始进度：'+t.progress+' · 目标分数：'+t.target+' 分':'原始进度 / 目标：'+t.progress+' / '+t.target+'（阅读、课文、闯关等目标可能是分数）','raw'),el('div',complete?'已完成':'未完成',complete?'ok':'pending'));if(t.postTest)row.append(el('div','学后测试不按单元划分','raw'));if(t.labelIssues?.length)row.append(el('div','缺少：'+t.labelIssues.join('、'),'pending'));if(t.append)row.append(el('div','系统标记：追加任务','raw'));details.append(row);}
      box.append(details);root.append(box);
    }
    card.scrollIntoView({block:'start'});
  }
  const temporary=new Map(),prefix='ss-caishi-renewal-v1:';
  let renewalBatch=null;
  function lookupRenewal(key){
    if(temporary.has(key))return temporary.get(key);
    try{const v=localStorage.getItem(prefix+key);return v==='yes'?true:v==='no'?false:null;}catch{return null;}
  }
  function syncNames(){
    cancelNameLookup();selected=null;namesReady=true;
    candidates=C.teacherEntries(batch).filter(e=>e.b.name&&!e.duplicateAccount).map(e=>({b:e.b,w:entrySource(e).w,ambiguous:e.duplicateName,resolved:e.verifiedRenewal?e:null}));
    nameMessage='已载入本次核对名单。'+(candidates.some(c=>c.ambiguous)?'同名账号请先核对换号。':'');
  }
  function changeLinks(groups,confirmed){
    if(busy||nameLoading||!groups.length||!batch?.finalVerified||groups.some(g=>!batch.renewals.includes(g)))return;
    let saved=true;
    for(const g of groups){
      g.remember=false;g.confirmed=confirmed;
      if(!g.key){saved=false;continue;}
      try{localStorage.setItem(prefix+g.key,confirmed?'yes':'no');temporary.delete(g.key);}
      catch{temporary.set(g.key,confirmed);saved=false;}
    }
    clearResult();syncNames();renewalBatch=null;
    if(previewURL){URL.revokeObjectURL(previewURL);previewURL=null;}
    render();renderBatch();
    const message=(confirmed?'已确认 ':'已取消对应 ')+groups.length+' 组。'+(saved?'本浏览器已记住。':'本次有效，下次请重新核对。')+'发布后老师页面才会更新。';
    $('publishStatus').textContent=message;
    $('renewalCard').prepend(el('p',message,saved?'note':'note error'));
  }
  function renderRenewals(){
    const card=$('renewalCard');
    card.hidden=busy||!batch?.finalVerified||!batch.renewals?.length||batch.stopped||!!batch.error;
    if(card.hidden||renewalBatch===batch)return;
    card.replaceChildren();renewalBatch=batch;
    const picked=new Set(),all=batch.renewals;
    for(const g of all){
      if(!g.remember||!g.key||!g.confirmed)continue;
      g.remember=false;
      try{if(lookupRenewal(g.key)===null)localStorage.setItem(prefix+g.key,'yes');}catch{}
    }
    const review=all.filter(g=>['conflict','blocked'].includes(C.accountDecision(g)));
    const waiting=all.filter(g=>!g.confirmed&&!review.includes(g));
    const known=all.filter(g=>g.confirmed);
    function row(g){
      const label=el('div');label.style.cssText='padding:10px 0;border-top:1px solid #ddebe4;overflow-wrap:anywhere';
      label.append(el('strong',g.name+' · '+g.entries[0].classLabel));
      for(const e of g.entries){
        const info=e.result?'完成 '+e.result.completed+' / '+e.result.total+' 项':e.status==='no-record'&&e.planVerified?'当天无任务':'读取待核对';
        label.append(el('div',(e.b.accountLabel||'编号 '+e.b.userId)+' · '+info,'muted'));
      }
      return label;
    }
    if(review.length){
      const alerts=el('details');alerts.append(el('summary','有 '+review.length+' 组账号需到顺势核对，暂不能复制','error'));
      for(const g of review){
        const item=row(g);item.append(el('div',C.accountDecision(g)==='conflict'?'多个账号都有当天任务，请核对后重新读取。':'记录未核实，请重新读取全部学生。','error'));alerts.append(item);
      }
      card.append(alerts);
    }
    if(waiting.length){
      const panel=el('details'),save=el('button','确认所选（0）','primary');
      panel.append(el('summary','核对换号 · '+waiting.length+' 组待确认'),el('p','只勾选确定属于同一名学生的账号组。未确认的同名账号暂不能复制。','note'));
      save.type='button';save.disabled=true;save.onclick=()=>changeLinks([...picked],true);
      for(const g of waiting){
        const label=el('label'),check=el('input');
        label.style.cssText='display:flex;align-items:center;gap:12px;margin:0;cursor:pointer';
        check.type='checkbox';check.style.cssText='width:23px;height:23px;flex:none;margin:0;accent-color:#168250';
        check.onchange=()=>{if(check.checked)picked.add(g);else picked.delete(g);save.disabled=!picked.size;save.textContent='确认所选（'+picked.size+'）';};
        label.append(check,row(g));panel.append(label);
      }
      panel.append(save);card.append(panel);
    }
    if(known.length){
      const manage=el('details');manage.append(el('summary','已确认换号 · '+known.length+' 组'));
      for(const g of known){
        const item=row(g),undo=el('button','取消对应');undo.type='button';undo.onclick=()=>changeLinks([g],false);item.append(undo);manage.append(item);
      }
      card.append(manage);
    }
  }

  function renderBatch(){
    renderRenewals();
    renderPublish();if(!batch){$('batchResult').hidden=true;return;}$('batchResult').hidden=false;
    const entries=C.teacherEntries(batch),hidden=batch.total-entries.length;
    const ok=entries.filter(e=>e.status==='ok'&&!e.duplicateName).length,review=entries.filter(e=>['review','identity'].includes(e.status)||e.status==='ok'&&e.duplicateName).length,missing=entries.filter(e=>e.status==='no-record').length,failed=entries.filter(e=>['error','changed'].includes(e.status)).length,pending=entries.filter(e=>['pending','reading'].includes(e.status)).length;
    const end=batch.running?'正在读取':batch.stopped?'已停止':batch.error?'核验未完成':'本次读取结束';
    const filteredNote=hidden?'\n经核对，已收起 '+hidden+' 个当天无任务的重复账号。':'';
    const classLines=(batch.classes||[]).length>1?'\n'+batch.classes.map(c=>(c.label||'班级')+'：'+(c.error?'读取失败，'+c.error:c.total===null?'名单尚未读取':c.read+' / '+c.total+' 名'+(c.finalVerified?'，已核验':''))).join('\n'):'';
    $('batchProgress').textContent=end+'：'+batch.read+' / '+batch.total+' 名学生'+(batch.running?'\n正在逐人读取并核对任务状态……':'');$('progress').hidden=false;$('progress').max=Math.max(1,batch.total);$('progress').value=batch.read;
    $('batchSummary').textContent=(batchScope?batchScope.label+'\n':'')+'任务日期：'+batch.date+' · 已读名单 '+batch.total+' 名\n已处理 '+batch.read+' 名 · 正常 '+ok+' 名 · 待核对 '+review+' 名 · 当天暂无任务 '+entries.filter(e=>e.status==='no-task').length+' 名 · 未查到记录 '+missing+' 名 · 失败或变化 '+failed+' 名 · 未读取 '+pending+' 名'+filteredNote+classLines+(batch.running?'\n核验结束后可逐人复制。':batch.error?'\n'+batch.error+'\n本次名单核验未完成，请重读或单独选择该班级。':batch.stopped?'\n本次没有完成名单核验，请重新读取后再复制。':'\n每位学生的结果以各自标注的核对时间为准。');
    const values=['all',...new Set(batch.entries.map(e=>e.grade).sort((a,b)=>(a||99)-(b||99)))];$('grades').replaceChildren();
    for(const value of values){const button=el('button',value==='all'?'全部年级':value?value+'年级':'未标年级');button.setAttribute('aria-pressed',String(grade===value));button.onclick=()=>{grade=value;renderBatch();};$('grades').append(button);}
    const query=$('batchSearch').value.trim(),shown=entries.filter(e=>(grade==='all'||e.grade===grade)&&e.displayName.includes(query));$('batchCount').textContent='当前显示 '+shown.length+' 名学生';$('batchCards').replaceChildren();
    for(const entry of shown){
      const box=el('article',null,'batchcard');box.dataset.student=entry.b.userId;box.dataset.classKey=entry.classKey;const head=el('div',null,'smallhead');head.append(el('span',entry.displayName,'name'),el('span',entry.grade?entry.grade+'年级':'未标年级','grade'));box.append(head);if(entry.classLabel)box.append(el('p',entry.classLabel,'muted'));
      if(entry.result){const r=entry.result;box.append(el('p','已完成 '+r.completed+' / '+r.total+' 项','ok'),el('p','核对时间：'+new Date(r.finishedAt).toLocaleTimeString('zh-CN',{hour12:false}),'stamp'));
        if(r.summaryReconciled)box.append(el('p','已按实际任务明细核对完成数量','muted'));
        if(entry.duplicateName)box.append(el('p','本次名单中有同名或重复账号记录，请先在原页面核对学生身份。','note error'));
        if(r.unknown.length)box.append(el('p','有 '+r.unknown.length+' 项任务名称或分类待核对，请查看明细。','pending'));
        else if(!r.completed)box.append(el('p','暂无已完成任务','muted'));
        if(r.text&&!entry.duplicateName){const ready=!busy&&batch.finalVerified,preview=el('details'),summary=el('summary','查看打卡文字'),area=el('textarea');area.value=r.text;area.readOnly=true;area.setAttribute('aria-label','打卡文字预览：'+entry.b.name);if(ready){preview.append(summary,area);box.append(preview);}const button=el('button','复制 '+entry.b.name+' 的已完成任务','primary');button.disabled=!ready;button.onclick=()=>{if(!busy&&batch.finalVerified)copy(r.text,button,area);};box.append(button);}
        const details=el('button',r.unknown.length?'查看问题和明细':'查看完成／未完成明细');details.disabled=busy||!batch.finalVerified;details.onclick=()=>show(r,{fromBatch:true,copyAllowed:!entry.duplicateName});box.append(details);
      }else{const label={pending:'尚未读取',reading:'正在读取……','no-task':'当天暂无任务','no-record':'未查到该日期记录',error:'读取失败',changed:'读取后任务有变化',identity:'学生姓名待核对'}[entry.status]||'等待核对';box.append(el('p',label,entry.status==='reading'?'ok':'pending'));if(entry.error&&entry.status!=='no-task')box.append(el('p',entry.error.text,'muted'));}
      if(!batch.running){const retry=el('button',entry.b.name?'重新读取 '+entry.b.name:'需在原页面登记姓名');retry.disabled=busy||!entry.b.name||entry.duplicateAccount||!!entry.verifiedRenewal||entry.duplicateName;if(entry.verifiedRenewal||entry.duplicateName)retry.textContent='换号核验需重读全部班级';retry.onclick=()=>loadOne({b:entry.b,w:entrySource(entry).w},{entry,detail:false});box.append(retry);}
      $('batchCards').append(box);
    }
    if(!shown.length)$('batchCards').append(el('p','没有找到符合条件的学生。','muted'));
  }
  function publication(){return P.snapshot(batch,scopes);}
  function renderPublish(){
    $('publishCard').hidden=!batch||batch.running;if(!batch)return;
    let data,error;try{data=publication();}catch(e){error=P.message(e);}
    $('publishSummary').textContent=data?'任务日期：'+data.date+' · '+data.classes.length+' 个班级 · '+data.students.length+' 名学生\n可复制打卡 '+data.students.filter(s=>s.status==='ok').length+' 名 · 暂无已完成任务 '+data.students.filter(s=>s.status==='empty').length+' 名 · 当天暂无任务 '+data.students.filter(s=>s.status==='no-task').length+' 名 · 待核对或需重读 '+data.students.filter(s=>!['ok','empty','no-task'].includes(s.status)).length+' 名':error;
    $('publishTeacher').disabled=busy||!data||!$('publishToken').value.trim();$('teacherPreview').disabled=busy||!data;$('publishToken').disabled=busy||!data;$('copyTeacherLink').disabled=publishing;
  }
  $('teacherLink').href=P.TEACHER_URL;$('teacherLink').style.color='#177d54';
  $('publishToken').oninput=renderPublish;
  $('copyTeacherLink').onclick=async()=>{try{await navigator.clipboard.writeText(P.TEACHER_URL);$('copyTeacherLink').textContent='已复制老师网址';}catch{$('publishStatus').textContent='老师固定网址：'+P.TEACHER_URL;}};
  $('teacherPreview').onclick=()=>{
    if(busy)return;try{const html=P.page(publication());if(previewURL)URL.revokeObjectURL(previewURL);previewURL=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));const link=document.createElement('a');link.href=previewURL;link.target='_blank';link.rel='noopener noreferrer';host.append(link);link.click();link.remove();$('publishStatus').textContent='已打开本次老师页面预览，尚未发布到网站。';}catch(e){$('publishStatus').textContent=P.message(e);}
  };
  $('publishTeacher').onclick=async()=>{
    if(busy)return;let data,token=$('publishToken').value.trim();try{data=publication();if(!token)throw Error('PUBLISH_TOKEN_REQUIRED');}catch(e){$('publishStatus').textContent=P.message(e);return;}
    busy=true;publishing=true;controller=new AbortController();render();renderBatch();
    try{const result=await P.publish({fetcher:window.fetch.bind(window),token,data,signal:controller.signal,onProgress:text=>{if(!closed)$('publishStatus').textContent=text;}});if(!closed){$('publishStatus').textContent='✓ 已提交 '+result.date+'、'+result.students+' 名学生的完成情况。\n请等待网站部署更新，老师刷新拍照版老师网址后，核对数据日期和更新提交时间。';$('teacherLink').href=P.TEACHER_URL+'?update='+result.commit.slice(0,12);}}
    catch(e){if(!closed)$('publishStatus').textContent=P.message(e);}
    finally{token='';$('publishToken').value='';publishing=false;busy=false;if(!closed){render();renderBatch();}}
  };
  $('batchSearch').oninput=renderBatch;
  async function loadOne(c,{entry=null,detail=true}={}){
    if(busy||nameLoading||!c||c.ambiguous)return;clearResult();
    if(c.resolved){
      const row=batch&&C.teacherEntries(batch).find(e=>e.verifiedRenewal&&C.sameStudent(e.b,c.b));
      if(!row||batch.date!==$('date').value){$('status').textContent='请重新读取全部学生。';return;}
      $('status').textContent=row.result?'本次批量核对结果。如需更新，请重新读取全部学生。':'当天暂无任务。';
      if(row.result)show(row.result);return;
    }
    busy=true;controller=new AbortController();const id=++run,date=$('date').value;let phase='核对姓名和日期';
    const linked=entry||(batch?.entries.find(e=>C.sameStudent(e.b,c.b)));if(linked){linked.planVerified=false;linked.result=null;linked.status='reading';linked.error=null;$('publishStatus').textContent='学生结果正在重新读取；需要再次发布，老师网站才会更新。';}render();renderBatch();
    try{const client=C.makeClient(c.w.fetch.bind(c.w),C.ORIGIN,{signal:controller.signal}),result=await C.readStudent({client,b:c.b,date,shouldStop:()=>controller.signal.aborted,onProgress:t=>{phase=t;if(!closed&&run===id)$('status').textContent=t;}});if(!closed&&run===id){$('status').textContent='✓ 已核对学生姓名、日期和实际完成状态。';if(linked){linked.result=result;linked.status=result.unknown.length?'review':'ok';}if(detail)show(result,{copyAllowed:!linked?.duplicateName});}}
    catch(e){if(!closed&&run===id){$('result').replaceChildren();$('result').hidden=true;$('status').textContent=controller.signal.aborted?'已停止读取。':C.message(e);if(!controller.signal.aborted){$('failureText').value=JSON.stringify({type:'顺势读取错误',version:'2026-12-31-photo29',student:c.b.name,date,stage:phase,errorCode:String(e.message||e),errorName:String(e.name||'Error'),message:C.message(e),...(e.summaryCheck?{summaryCheck:e.summaryCheck}:{})},null,2);$('copyFailure').hidden=false;$('copyFailure').onclick=()=>{$('failureText').hidden=false;copy($('failureText').value,$('copyFailure'),$('failureText'));};}if(linked){linked.planVerified=false;linked.result=null;linked.status=e.message==='NO_CONFIRMED_PLAN'?'no-record':'error';linked.error={code:e.message,text:$('status').textContent};}if(batch&&/HTTP_40[13]|LOGIN|STUDENT_BINDING_MISMATCH/.test(e.message)){batch.finalVerified=false;batch.error=C.message(e);}}}
    finally{busy=false;if(!closed){if(linked&&batch)batch.read=batch.entries.filter(e=>!['pending','reading'].includes(e.status)).length;render();renderBatch();}}
  }
  $('read').onclick=()=>loadOne(selected);
  $('readAll').onclick=async()=>{
    const s=scope();if(busy||nameLoading||!s)return;cancelNameLookup();nameCache.clear();clearBatch();busy=true;controller=new AbortController();const id=++run,date=$('date').value;batchScope=s;selected=null;candidates=[];$('batchProgress').textContent='正在核对班级完整名单和所有分页……';render();
    try{const active=s.classes||[s],classes=active.map(g=>({scope:g,anchor:g.anchor,label:g.label,client:C.makeClient(g.w.fetch.bind(g.w),C.ORIGIN,{signal:controller.signal})}));await C.readBatch({...(s.classes?{classes}:{...classes[0]}),date,lookupRenewal,signal:controller.signal,onUpdate:value=>{if(closed||run!==id)return;const first=!batch;batch=value;if(first||!value.running){if(value.finalVerified)syncNames();else candidates=C.teacherEntries(batch).filter(e=>e.b.name&&!e.duplicateAccount).map(e=>({b:e.b,w:entrySource(e).w,ambiguous:e.duplicateName}));$('source').textContent='已读取 '+s.label+' 名单：'+batch.total+' 名学生；可按年级查看结果。';render();}renderBatch();}});}
    catch(e){if(!closed&&run===id){$('batchProgress').textContent=controller.signal.aborted?'已停止读取。':C.message(e);if(batch){batch.running=false;batch.error=$('batchProgress').textContent;batch.finalVerified=false;}}}
    finally{busy=false;if(!closed){render();renderBatch();}}
  };
  $('stop').onclick=()=>{controller?.abort();$('stop').disabled=true;$('batchProgress').textContent='正在停止，已读结果暂不复制……';};
  locate();
  const mobileStyle=document.createElement('style');mobileStyle.textContent='section{width:100%;overflow-x:hidden}.wrap{min-width:0}input[type=date]{display:block;-webkit-appearance:none;appearance:none;min-width:0;max-width:100%;width:100%;min-height:48px;text-align:left}';shadow.append(mobileStyle);
})();
