import { randomUUID } from 'node:crypto';
import { pool } from '../../../db/pool.js';
import { parameterSelection, transaction } from './selections.service.js';
import { horoshopParameters } from './parameters.service.js';
import { readRegistry, saveRegistry } from './parameter-registry.service.js';
import { describeClaim, eligible, fieldId, fillError, reportFor, reportStatus } from './parameter-fill.domain.js';
import { isColor } from './parameter-keys.js';

const leaseMs = 10 * 60_000;
const json = JSON.stringify;
const expired = () => fillError('Резервування завершилось. Отримайте завдання повторно.');
const stale = () => fillError('Вибірка або чернетка змінилася. Оновіть дані.');
const active = job => job.worker && new Date(job.lease_until).getTime() > Date.now();
const reset = 'worker=NULL, claim_id=NULL, claim_fields=NULL, lease_until=NULL, activity=NULL';
const elapsed = fill => Number(fill.elapsed_ms) +
  (fill.active_since ? Math.max(0, Date.now() - new Date(fill.active_since).getTime()) : 0);
const stamp = (fill) => ({ fillId:fill.id, workerLimit:fill.worker_limit, status:fill.status,
  reviewRevision:fill.review_revision, revision:fill.selection_revision });
const targetOf = ({productId,modificationId,productSku,sku,title,productTitle,brand,category}) =>
  ({productId,modificationId,productSku,sku,title,productTitle,brand,category});

async function find(db,selection,userId,input,lock=false) {
  const {connection} = selection;
  const { rows:[fill] } = await db.query(`SELECT * FROM search_horoshop_parameter_fills
    WHERE connection_id=$1 AND generation=$2 AND selection_id=$3 AND selection_revision=$4${lock?' FOR UPDATE':''}`,
  [connection.id,connection.generation,selection.id,selection.revision]);
  if (fill && fill.actor_id !== userId) throw fillError('Ця вибірка вже в роботі іншого користувача.',403);
  if (input.fillId && input.fillId !== fill?.id) throw stale();
  if (input.reviewRevision && input.reviewRevision !== fill?.review_revision) throw stale();
  return fill;
}

// The store row serializes short claim and dictionary commits across replicas.
// Never hold the row lock while fetching data from the shop or researching sources.
const writes = new Map();
async function write(selection,userId,input,fn) {
  // Queue locally before checking out a pool connection. PostgreSQL also serializes other replicas.
  const id = selection.connection.id;
  const previous = writes.get(id) ?? Promise.resolve();
  const current = previous.then(() => commit(selection,userId,input,fn));
  const tail = current.catch(() => {});
  writes.set(id,tail);
  try { return await current; }
  finally { if (writes.get(id) === tail) writes.delete(id); }
}

async function commit(selection,userId,input,fn) {
  return transaction(async db=>{
    const {connection} = selection;
    const current = await db.query(`SELECT id FROM search_horoshop_connections
      WHERE id=$1 AND generation=$2 AND status='connected' FOR UPDATE`,[connection.id,connection.generation]);
    const selected = await db.query('SELECT id FROM search_horoshop_selections WHERE id=$1 AND revision=$2 FOR UPDATE',
      [selection.id,selection.revision]);
    if (!current.rowCount || !selected.rowCount) throw stale();
    const fill = await find(db,selection,userId,input,true);
    return fn(db,fill);
  });
}

async function start(userId,input) {
  const selection = await parameterSelection(userId,input.selectionId);
  if (selection.revision !== input.revision || !selection.items.length) throw stale();
  return write(selection,userId,input,async(db,existing)=>{
    if (existing) return { ...stamp(existing), resumed:true };
    const {connection,items}=selection;
    const { rows:[fill] }=await db.query(`INSERT INTO search_horoshop_parameter_fills
      (connection_id,generation,selection_id,selection_revision,actor_id,worker_limit,status)
      VALUES ($1,$2,$3,$4,$5,$6,'running') RETURNING *`,
    [connection.id,connection.generation,selection.id,selection.revision,userId,
      Math.min(new Set(items.map(i=>i.productId)).size,input.workerLimit)]);
    for(let offset=0;offset<items.length;offset+=200){
      const args=[fill.id];
      const tuples=items.slice(offset,offset+200).map((item,i)=>{
        args.push(item.productId,json(targetOf(item)));
        return '($1,'+(offset+i)+',$'+(args.length-1)+',$'+args.length+'::jsonb)';
      });
      await db.query('INSERT INTO search_horoshop_parameter_jobs (fill_id,position,product_id,target) VALUES '+tuples.join(','),args);
    }
    return { ...stamp(fill), resumed:false };
  });
}

function currentTarget(selection,job) {
  const target=selection.items.find(i=>i.productId===job.target.productId && i.modificationId===job.target.modificationId);
  if(!target || target.sku!==job.target.sku || target.productSku!==job.target.productSku || target.title!==job.target.title ||
    target.category!==job.target.category) throw stale();
  return target;
}

async function bound(db,id,input) {
  const {rows:[job]}=await db.query(`SELECT * FROM search_horoshop_parameter_jobs
    WHERE fill_id=$1 AND worker=$2 AND claim_id=$3`,[id,input.worker,input.claimId]);
  if(!job || !active(job) || job.report) throw expired();
  return job;
}

async function claim(userId,input) {
  const selection=await parameterSelection(userId,input.selectionId);
  const job=await write(selection,userId,input,async(db,fill)=>{
    if(input.worker>fill.worker_limit) throw fillError('Недоступний номер виконавця.',422);
    if(fill.status!=='running') return {status:fill.status};
    const now=new Date();
    await db.query(`UPDATE search_horoshop_parameter_jobs SET ${reset},last_issue='Резервування завершилося'
      WHERE fill_id=$1 AND lease_until <= $2`,[fill.id,now]);
    const {rows:[own]}=await db.query('SELECT * FROM search_horoshop_parameter_jobs WHERE fill_id=$1 AND worker=$2',
      [fill.id,input.worker]);
    let next=own;
    if(!own){
      const {rows:busy}=await db.query('SELECT product_id FROM search_horoshop_parameter_jobs WHERE lease_until > $1',[now]);
      const used=new Set(busy.map(r=>r.product_id));
      const {rows}=await db.query(`SELECT id,product_id FROM search_horoshop_parameter_jobs
        WHERE fill_id=$1 AND report IS NULL AND worker IS NULL ORDER BY position`,[fill.id]);
      next=rows.find(r=>!used.has(r.product_id));
      if(!next) return {status:rows.length?'waiting':'empty'};
    }
    if (!fill.active_since) {
      await db.query('UPDATE search_horoshop_parameter_fills SET active_since=$2 WHERE id=$1',[fill.id,now]);
    }
    const q=await db.query(`UPDATE search_horoshop_parameter_jobs SET worker=$2,claim_id=$3,lease_until=$4,activity=$5
      WHERE id=$1 AND report IS NULL AND (worker IS NULL OR worker=$2) RETURNING *`,
    [next.id,input.worker,own?.claim_id || randomUUID(),new Date(Date.now()+leaseMs),own?.activity || 'reading']);
    if(!q.rowCount) throw expired();
    return q.rows[0];
  });
  if(!job.id) return job;
  const ref={...input,claimId:job.claim_id};
  try {
    const target=currentTarget(selection,job);
    const registry=await readRegistry(selection.connection);
    const row=await horoshopParameters.inspect(selection,target,registry);
    const fields=describeClaim(row,registry,input.includeExisting);
    const q=await pool.query(`UPDATE search_horoshop_parameter_jobs SET claim_fields=$3::jsonb,
      activity=CASE WHEN activity='reading' THEN 'searching' ELSE activity END
      WHERE id=$1 AND claim_id=$2 AND lease_until>$4`,[job.id,job.claim_id,
      json({template:row.template,keys:fields.map(f=>f.key),definitions:fields.map(definition),
        includeExisting:input.includeExisting ?? false}),new Date()]);
    if(!q.rowCount) throw expired();
    return { ...ref, status:'claimed', leaseUntil:job.lease_until, target:targetOf(target),template:row.template,fields };
  } catch(error) {
    await pool.query(`UPDATE search_horoshop_parameter_jobs SET ${reset},last_issue='Помилка читання з магазину'
      WHERE id=$1 AND claim_id=$2`,[job.id,job.claim_id]);
    throw error;
  }
}

function definition({ key, label, type, dictionary }) {
  return json([key,label,type,dictionary]);
}

async function progress(userId,input) {
  const selection=await parameterSelection(userId,input.selectionId,{withItems:false});
  return write(selection,userId,input,async(db,fill)=>{
    const job=await bound(db,fill.id,input);
    if (fill.status!=='running' || !job.claim_fields || job.activity==='saving') throw expired();
    const leaseUntil=new Date(Date.now()+leaseMs);
    await db.query('UPDATE search_horoshop_parameter_jobs SET activity=$2,lease_until=$3 WHERE id=$1',
      [job.id,input.activity,leaseUntil]);
    return {activity:input.activity,leaseUntil};
  });
}

async function submit(userId,input) {
  const selection=await parameterSelection(userId,input.selectionId);
  const session=await find(pool,selection,userId,input);
  const job=await bound(pool,session.id,input);
  const target=currentTarget(selection,job);
  const saving=await pool.query(`UPDATE search_horoshop_parameter_jobs SET activity='saving'
    WHERE id=$1 AND claim_id=$2 AND lease_until>$3`,[job.id,input.claimId,new Date()]);
  if (!saving.rowCount) throw expired();
  try {
    const row=await horoshopParameters.inspect(selection,target);
    return await saveReport(selection,userId,input,job,row);
  } catch (error) {
    await pool.query('UPDATE search_horoshop_parameter_jobs SET activity=$3 WHERE id=$1 AND claim_id=$2',
      [job.id,input.claimId,job.activity]);
    throw error;
  }
}

async function saveReport(selection,userId,input,job,row) {
  return write(selection,userId,input,async(db,fill)=>{
    const current=await bound(db,fill.id,input);
    if(fill.status!=='running'||current.claim_fields?.template!==row.template) throw expired();
    const registry=await readRegistry(selection.connection,db);
    const {includeExisting=false}=current.claim_fields;
    if(row.fields.some(f=>eligible(f,includeExisting) && current.claim_fields.keys.includes(f.key) &&
      !current.claim_fields.definitions.includes(definition(f)))) throw stale();
    const report=reportFor(row,registry,input.answers,current.claim_fields.keys,includeExisting);
    const additions=report.fields.filter(f=>f.created.length).map(f=>({key:f.key,dictionary:f.dictionary,values:f.created}));
    if(additions.length) await saveRegistry(db,[selection.connection.id,selection.connection.generation],userId,
      registry,'mcp',{fillId:fill.id,jobId:job.id,additions});
    const saved=await db.query(`UPDATE search_horoshop_parameter_jobs SET ${reset},last_issue=NULL,report=$3::jsonb
      WHERE id=$1 AND claim_id=$2 AND report IS NULL`,[job.id,input.claimId,json({...report,worker:input.worker})]);
    if(!saved.rowCount) throw expired();
    return {jobId:job.id,status:report.status,created:additions,proposed:report.fields.filter(f=>f.value).length,
      skipped:report.fields.filter(f=>f.issue).map(f=>({key:f.key,issue:f.issue}))};
  });
}

async function release(userId,input) {
  const selection=await parameterSelection(userId,input.selectionId,{withItems:false});
  return write(selection,userId,input,async(db,fill)=>{
    const job=await bound(db,fill.id,input);
    await db.query(`UPDATE search_horoshop_parameter_jobs SET ${reset},last_issue=$2 WHERE id=$1`,[job.id,input.reason]);
    return {released:true};
  });
}

// Keep publication outcomes separate from the immutable search evidence.
async function jobsFor(db,fill) {
  const {rows:jobs}=await db.query('SELECT * FROM search_horoshop_parameter_jobs WHERE fill_id=$1 ORDER BY position',[fill.id]);
  const {rows:operations}=await db.query(`SELECT fill_id,status,changes,results,delivery,checked_at FROM search_horoshop_parameter_operations
    WHERE (fill_id=$1 AND status <> 'preview') OR
      (fill_id IS NULL AND actor_id=$2 AND selection_id=$3 AND selection_revision=$4 AND generation=$5
        AND status IN ('verified','partial') AND finished_at >= $6)
    ORDER BY created_at`,[fill.id,fill.actor_id,fill.selection_id,fill.selection_revision,fill.generation,fill.created_at]);
  const outcomes=new Map();
  // Older editor imports were not linked to the fill. Only count the exact verified value.
  const manual=new Map();
  for(const op of operations) op.changes.forEach((change,i)=>{
    const id=fieldId(change.sku,change.key);
    if(op.fill_id) outcomes.set(id,op.delivery==='sent' && !op.checked_at ? 'sent' : op.results?.[i]?.status || op.status);
    else if(op.results?.[i]?.status==='verified') manual.set(id,op.results[i].actual);
  });
  return jobs.map(job=>{
    const busy=active(job);
    const fields=(job.report?.fields || []).filter(f=>!isColor(f)).map(f=>{
      const id=fieldId(job.target.sku,f.key);
      const value=f.type==='multi' && f.value ? f.value.split(';').map(v=>v.trim()).join('; ') : f.value;
      const matched=value && manual.get(id)===value;
      return {...f,...(value ? {value} : {}),publication:matched?'verified':outcomes.get(id)};
    });
    return {...job.target,jobId:job.id,status:job.report ? reportStatus(fields) : (busy?'working':'pending'),fields,
      activity:busy?job.activity || 'searching':undefined,
      worker:busy?job.worker:job.report?.worker,claimId:busy?job.claim_id:undefined,leaseUntil:busy?job.lease_until:undefined,
      skippedExisting:job.report?.skippedExisting || 0,lastIssue:job.last_issue};
  });
}

async function status(userId,input) {
  const selection=await parameterSelection(userId,input.selectionId,{withItems:false});
  const fill=await find(pool,selection,userId,input);
  if(!fill) return {fillId:null,revision:selection.revision};
  const jobs=await jobsFor(pool,fill);
  const workers=jobs.filter(j=>j.status==='working').map(({worker,sku,title,activity,claimId,leaseUntil})=>
    ({worker,sku,title,activity,claimId,leaseUntil})).sort((a,b)=>a.worker-b.worker);
  const pending=jobs.filter(j=>j.status==='pending').length;
  const fields=jobs.flatMap(j=>j.fields);
  const {offset,filter}=input;
  const list=jobs.filter(j=>filter==='all'||filter===j.status||
    (filter==='created' && j.fields.some(f=>f.created.length)) ||
    (filter==='issues' && (j.lastIssue || j.fields.some(f=>f.issue || ['failed','unverified'].includes(f.publication)))));
  const end=offset+15;
  return {...stamp(fill),total:jobs.length,pending,working:workers.length,workers,done:jobs.length-pending-workers.length,
    elapsedMs:elapsed(fill), clockRunning:!!fill.active_since, available:fields.filter(f=>f.value && !f.publication).length,
    proposed:fields.filter(f=>f.value).length,skipped:fields.filter(f=>f.issue).length,
    skippedExisting:jobs.reduce((n,j)=>n+j.skippedExisting,0),created:fields.reduce((n,f)=>n+f.created.length,0),
    accepted:fields.filter(f=>f.accepted && !f.publication).length,published:fields.filter(f=>f.publication==='verified').length,
    matched:list.length,items:list.slice(offset,end),nextOffset:end<list.length?end:null};
}

async function control(userId,input) {
  const selection=await parameterSelection(userId,input.selectionId,{withItems:false});
  return write(selection,userId,input,async(db,fill)=>{
    const next={pause:'paused',resume:'running',finish:'finished'}[input.action];
    if(fill.status===next) return stamp(fill);
    if(fill.status==='finished') throw stale();
    if(next==='finished'){
      const pending=await db.query('SELECT id FROM search_horoshop_parameter_jobs WHERE fill_id=$1 AND report IS NULL LIMIT 1',[fill.id]);
      if(pending.rowCount) throw fillError('Є неопрацьовані позиції.');
    }
    if(next==='paused') await db.query(`UPDATE search_horoshop_parameter_jobs SET ${reset}
      WHERE fill_id=$1 AND worker IS NOT NULL`,[fill.id]);
    await db.query('UPDATE search_horoshop_parameter_fills SET status=$2,elapsed_ms=$3,active_since=NULL WHERE id=$1',
      [fill.id,next,elapsed(fill)]);
    return stamp({...fill,status:next});
  });
}

async function revise(userId,input,retry) {
  const selection=await parameterSelection(userId,input.selectionId,{withItems:false});
  return write(selection,userId,input,async(db,fill)=>{
    if(fill.status!=='finished'||(input.key && !input.jobId)) throw stale();
    const jobs=await jobsFor(db,fill);
    if(jobs.some(j=>j.fields.some(f=>f.publication==='running'))) throw fillError('Триває передача в Хорошоп.');
    let changed=0;
    if(retry){
      const chosen=jobs.filter(j=>input.jobIds.includes(j.jobId));
      if(chosen.length!==input.jobIds.length || chosen.some(j=>j.fields.some(f=>f.publication))) throw stale();
      for(const j of chosen){
        await db.query('UPDATE search_horoshop_parameter_jobs SET report=NULL,last_issue=NULL WHERE id=$1',[j.jobId]);
        changed++;
      }
    } else {
      for(const j of jobs){
        if(input.jobId && input.jobId!==j.jobId) continue;
        let edited=false;
        for(const f of j.fields){
          if(!f.value || f.publication || (input.key && f.key!==input.key) || f.accepted===input.accepted) continue;
          f.accepted=input.accepted;
          edited=true;
          changed++;
        }
        if(edited) await db.query('UPDATE search_horoshop_parameter_jobs SET report=$2::jsonb WHERE id=$1',
          [j.jobId,json({status:j.status,worker:j.worker,skippedExisting:j.skippedExisting,fields:j.fields})]);
      }
    }
    if(!changed) throw fillError('Немає доступних змін.');
    const {rows:[next]}=await db.query(`UPDATE search_horoshop_parameter_fills
      SET status=$2,review_revision=review_revision+1 WHERE id=$1 RETURNING *`,[fill.id,retry?'running':'finished']);
    return {...stamp(next),changed};
  });
}

function acceptedChanges(jobs) {
  return jobs.flatMap(({productId,modificationId,sku,fields})=>fields.filter(f=>f.accepted && f.value && !f.publication)
    .map(({key,value})=>({productId,modificationId,sku,key,before:'',value})));
}

// Compact editor overlay for all pages. Shared selections never expose another user's draft.
async function draft(userId,{selectionId}) {
  const selection=await parameterSelection(userId,selectionId,{withItems:false});
  const {connection}=selection;
  const {rows:[fill]}=await pool.query(`SELECT * FROM search_horoshop_parameter_fills
    WHERE connection_id=$1 AND generation=$2 AND selection_id=$3 AND selection_revision=$4 AND actor_id=$5`,
  [connection.id,connection.generation,selection.id,selection.revision,userId]);
  if(!fill || fill.status!=='finished') return {revision:selection.revision,fillId:null,status:fill?.status ?? null,changes:[]};
  return {...stamp(fill),changes:acceptedChanges(await jobsFor(pool,fill))};
}

async function preview(userId,input,edits=[]) {
  const selection=await parameterSelection(userId,input.selectionId,{withItems:false});
  const fill=await find(pool,selection,userId,input);
  if(fill.status!=='finished') throw stale();
  const manual=new Set(edits.map(f=>fieldId(f.sku,f.key)));
  const proposed=acceptedChanges(await jobsFor(pool,fill)).filter(f=>!manual.has(fieldId(f.sku,f.key)));
  const changes=[...edits,...proposed];
  if(!changes.length) throw fillError('Немає вибраних полів для передачі.');
  return horoshopParameters.preview(userId,{selectionId:selection.id,revision:selection.revision,changes},fill);
}

export const parameterFill = { start,status,claim,progress,submit,release,control,preview,draft,
  review:(userId,input)=>revise(userId,input,false),retry:(userId,input)=>revise(userId,input,true) };
