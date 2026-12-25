import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { workspaceAppHtml } from '../src/modules/search/horoshop/workspace-app.js';

const selectionId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const entry = {key:'top.refresh',label:'Частота',value:'120 Гц',accepted:true,created:['120 Гц'],
  evidence:'Модель збігається',confidence:'high',sources:['https://example.org/spec','javascript:alert(1)']};
const item = {jobId:'job',sku:'MT-1',title:'Монітор',status:'partial',fields:[entry,
  {key:'top.size',label:'Діагональ',accepted:false,issue:'missing',created:[],sources:[],evidence:'Немає даних'}]};
const report = {fillId:'run',status:'finished',reviewRevision:1,elapsedMs:94000,clockRunning:false,
  total:1,done:1,pending:0,proposed:1,accepted:1,available:1,skipped:1,created:1,published:0,working:0,
  workerLimit:1,workers:[],matched:1,nextOffset:null,items:[item]};
const flush = () => new Promise(resolve=>setImmediate(resolve));

async function setup(t, initial=report, preferred=selectionId) {
  const data=structuredClone(initial);
  const log=[];
  const notify=(win,payload)=>win.dispatchEvent(new win.MessageEvent('message',{
    source:win,data:{jsonrpc:'2.0',...payload}
  }));
  const preview={operationId:'op',expiresAt:new Date(Date.now()+100000).toISOString(),
    selectionName:'Монітори',changes:[{...entry,sku:item.sku,title:item.title,before:''}],results:[],remaining:0};
  let tick;
  const dom=new JSDOM(workspaceAppHtml,{runScripts:'dangerously',pretendToBeVisual:true,beforeParse(win){
    win.HTMLDialogElement.prototype.showModal=function () { this.open=true; };
    win.HTMLDialogElement.prototype.close=function () { this.open=false; this.dispatchEvent(new win.Event('close')); };
    win.setInterval=(cb,ms)=>{ if(!tick && ms===1000) tick=cb; };
    win.postMessage=message=>{
      if(!message.id) return;
      queueMicrotask(()=>{
        const {method,params}=message;
        const name=params.name?.replace('horoshop_parameters_','') ?? method;
        const args=params.arguments ?? params;
        log.push({name,args});
        const send=result=>notify(win,{id:message.id,result:{structuredContent:result}});
        if(method==='ui/initialize') {
          notify(win,{method:'ui/notifications/tool-result',params:{structuredContent:{
            view:'parameters',globalSelectionId:preferred,workspaceUrl:'https://example.org/tools/horoshop-photo-parser'
          }}});
          notify(win,{id:message.id,result:{hostCapabilities:{}}});
        } else if(method!=='tools/call') send({});
        else if(name==='horoshop_selections_list') send({items:[{id:selectionId,name:'Монітори',itemCount:1}]});
        else if(name==='fill_status' && data.denied) notify(win,{id:message.id,
          result:{isError:true,structuredContent:{message:'Немає доступу'}}});
        else if(name==='fill_status') send(structuredClone(data));
        else if(name==='fill_control'){
          data.status=args.action==='pause'?'paused':'running';
          data.working=0; data.workers=[];
          send({});
        } else if(name==='fill_review') {
          data.items[0].fields[0].accepted=args.accepted;
          data.reviewRevision++;
          data.accepted=Number(args.accepted);
          send({});
        } else if(name==='fill_preview') send(preview);
        else if(name==='publish') send({...preview,status:'sent',delivery:'sent',results:[{status:'unverified'}]});
        else if(name==='verify') send({...preview,status:'verified',results:[{status:'verified'}]});
        else if(name==='fill_retry') {
          data.status='running';data.done=0;data.pending=1;
          send({});
        } else assert.fail(name);
      });
    };
  }});
  t.after(()=>dom.window.close());
  await flush();
  const el=id=>dom.window.document.getElementById(id);
  const click=async id=>{ el(id).click(); await flush(); };
  const calls=name=>log.filter(event=>event.name===name).map(event=>event.args);
  return {el,click,calls,log,data,tick,preview};
}

test('matching local values end review without a publish option',async t=>{
  const {el,click,calls,preview}=await setup(t);
  Object.assign(preview,{status:'unchanged',operationId:null,changes:[]});
  await click('fill-preview');
  assert.equal(el('fill-confirm').hidden,true);
  assert.match(el('fill-info').textContent,/локальними даними/);
  await click('fill-confirm');
  assert.equal(calls('publish').length,0);
});

test('direct dashboard opens read-only, reviews one field, cancels preview, publishes only on separate approval',async t=>{
  const {el,click,calls}=await setup(t);
  assert.equal(el('photo-view').hidden,true);
  assert.equal(el('fill-picker').value,selectionId);
  assert.equal(calls('ui/message').length,0);
  assert.match(el('fill-time').textContent,/00:01:34/);
  assert.match(el('fill-items').textContent,/Нове значення.*120 Гц.*Модель збігається.*Не знайдено/s);
  assert.equal(el('fill-items').querySelectorAll('.pf-links button').length,1);
  el('fill-items').querySelector('.pf-links button').click();
  await flush();
  assert.deepEqual(calls('ui/open-link').map(a=>a.url),['https://example.org/spec']);
  el('fill-items').querySelector('input').click();
  await flush();
  assert.deepEqual({...calls('fill_review')[0]},{selectionId,fillId:'run',reviewRevision:1,jobId:'job',key:'top.refresh',accepted:false});
  assert.equal(el('fill-preview').disabled,true);
  await click('fill-all');
  await click('fill-preview');
  assert.equal(calls('fill_preview')[0].reviewRevision,3);
  assert.match(el('fill-changes').textContent,/MT-1.*Частота.*120 Гц/s);
  await click('fill-close');
  assert.equal(calls('publish').length,0);
  await click('fill-preview');
  await click('fill-confirm');
  assert.deepEqual({...calls('publish')[0]},{operationId:'op',confirm:true});
  assert.match(el('fill-info').textContent,/Передано.*синхронізації/);
  assert.equal(calls('verify').length,0);
  await click('fill-confirm');
  assert.equal(calls('publish').length,1);
  assert.deepEqual({...calls('verify')[0]},{operationId:'op'});
  assert.match(el('fill-info').textContent,/Підтверджено 1 із 1/);
  assert.equal(el('fill-confirm').hidden,true);
});

test('progress follows the actual live worker, pause and resume require user actions, hidden view stops polling',async t=>{
  const {el,click,calls,data,tick}=await setup(t,{...report,status:'running',clockRunning:true,working:1,done:0,
    workers:[{worker:1,title:'Монітор',sku:'MT-1',activity:'verifying'}]});
  assert.match(el('fill-workers').textContent,/№1.*Монітор.*MT-1.*Перевірка джерел/s);
  assert.equal(el('start-fill').disabled,true);
  const date=el('fill-picker').ownerDocument.defaultView.Date;
  const now=date.now();
  data.workers[0].activity='saving';
  date.now=()=>now+5500;
  tick();
  await flush();
  assert.match(el('fill-workers').textContent,/Збереження результатів/);
  await click('pause-fill');
  assert.equal(calls('fill_control')[0].action,'pause');
  assert.equal(calls('ui/message').length,0);
  await click('start-fill');
  assert.equal(calls('fill_control')[1].action,'resume');
  assert.equal(calls('ui/message').length,1);
  el('characteristics').hidden=true;
  const before=calls('fill_status').length;
  date.now=()=>now+15000;
  tick();
  assert.equal(calls('fill_status').length,before);
});

test('filter, pagination and explicit retry stay within one selected job',async t=>{
  const {el,click,calls,data}=await setup(t,{...report,nextOffset:15,matched:16});
  const filter=el('fill-filter');
  filter.value='created';
  filter.dispatchEvent(new filter.ownerDocument.defaultView.Event('change'));
  await flush();
  assert.equal(calls('fill_status').at(-1).filter,'created');
  data.nextOffset=null;
  await click('fill-next');
  assert.equal(calls('fill_status').at(-1).offset,15);
  el('fill-items').querySelector('.pf-retry').click();
  assert.equal(calls('fill_retry').length,0);
  await click('fill-confirm');
  assert.deepEqual([...calls('fill_retry')[0].jobIds],['job']);
  assert.equal(calls('ui/message').length,1);
  assert.equal(calls('fill_status').at(-1).offset,0);
  assert.equal(calls('publish').length,0);
});

test('access loss drops the previous report and disables all draft actions',async t=>{
  const {el,click,calls,data}=await setup(t);
  assert.match(el('fill-items').textContent,/Монітор/);
  data.denied=true;
  await click('fill-progress');
  assert.match(el('fill-summary').textContent,/Немає доступу/);
  assert.equal(el('fill-items').textContent,'');
  assert.equal(el('fill-stats').hidden,true);
  assert.equal(el('fill-preview').disabled,true);
  await click('fill-preview');
  assert.equal(calls('fill_preview').length,0);
});

test('no automatic selection or write when opening the dashboard without an explicit ID',async t=>{
  const {el,calls}=await setup(t,report,null);
  assert.equal(el('fill-picker').value,'');
  assert.equal(el('start-fill').disabled,true);
  assert.equal(calls('fill_status').length,0);
  assert.equal(calls('ui/message').length,0);
});
