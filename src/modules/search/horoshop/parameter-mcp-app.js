// Embedded as a self-contained function in the MCP resource. Keep host dependencies explicit.
export function mountParameterPanel({ window, document, byId, make, call, tool, readResult, safeUrl,
  loadParameters, closeParameters, openLink, loadOptions, workspace }) {
  const root = byId('characteristics');
  const picker = byId('fill-picker');
  const filter = byId('fill-filter');
  const summary = byId('fill-summary');
  const start = byId('start-fill');
  const pause = byId('pause-fill');
  const dialog = byId('fill-dialog');
  const confirm = byId('fill-confirm');
  const warning = byId('fill-warning');
  const labels = { running: 'Пошук', paused: 'Призупинено', finished: 'Завершено',
    ready: 'Заповнено', partial: 'Частково', missing: 'Без пропозицій', unchanged: 'Без змін',
    pending: 'У черзі', working: 'У роботі', reading: 'Читання з магазину', searching: 'Пошук характеристик',
    verifying: 'Перевірка джерел', saving: 'Збереження результатів', verified: 'Підтверджено',
    sent: 'Передано, очікує перевірки', failed: 'Не збігається', unverified: 'Не підтверджено' };
  const reasons = { missing: 'Не знайдено', conflict: 'Суперечливі джерела', protected: 'Список захищено',
    format: 'Невідомий формат', unconfirmed: 'Недостатньо доказів', unmapped: 'Перевірте зіставлення' };
  const confidence = {high:'Висока', medium:'Середня', low:'Низька'};
  const api = async (name, args) => readResult(await tool('horoshop_parameters_' + name, args));
  const clearReport = () => {
    report = null;
    fingerprint = '';
    closeParameters();
    for (const id of ['fill-items','fill-workers','fill-counts','fill-changes']) byId(id).replaceChildren();
  };
  const run = () => ({selectionId:picker.value, fillId:report.fillId});
  const draft = () => ({...run(), reviewRevision:report.reviewRevision});
  let report = null;
  let offset = 0;
  let received = 0;
  let generation = 0;
  let polling = false;
  let pending = false;
  let locked = false;
  let sentAt = 0;
  let fingerprint = '';
  let lastSync = 0;
  const note = (text, error = false) => {
    summary.textContent = text;
    summary.classList.toggle('error', error);
  };
  function controls() {
    const selected = !!picker.value;
    const hasRun = !!report?.fillId;
    const finished = report?.status === 'finished';
    const paused = report?.status === 'paused';
    const drained = hasRun && report.done === report.total;
    const blocked = pending || locked;
    const waiting = sentAt && Date.now() - sentAt < 30000;
    picker.disabled = pending || picker.options.length < 2;
    byId('fill-links').hidden = !selected;
    byId('fill-stats').hidden = byId('fill-report').hidden = !hasRun;
    byId('fill-actions').hidden = !finished;
    byId('tab-photos').disabled = byId('tab-parameters').disabled = pending;
    start.hidden = finished;
    start.disabled = blocked || !selected || !report || (!!waiting && !paused && !drained) || !!report?.working;
    start.textContent = drained ? 'Завершити пошук' : paused ? 'Продовжити пошук' : report?.working ?
      'Пошук триває' : waiting ? 'Очікуємо Codex…' : hasRun ? 'Запустити виконавців' : 'Запустити пошук';
    pause.hidden = report?.status !== 'running' || drained;
    pause.disabled = pending;
    byId('fill-progress').disabled = pending;
    byId('fill-current').disabled = pending || !selected;
    filter.disabled = pending;
    byId('fill-pages').hidden = !hasRun || (!offset && report.nextOffset == null);
    byId('fill-prev').disabled = pending || !offset;
    byId('fill-next').disabled = pending || report?.nextOffset == null;
    byId('fill-all').disabled = blocked || !finished || report.accepted >= report.available;
    byId('fill-none').disabled = byId('fill-preview').disabled = blocked || !finished || !report.accepted;
    byId('fill-items').inert = blocked;
    byId('fill-close').disabled = pending;
    confirm.disabled = pending;
  }
  function clear() {
    generation++;
    locked = false;
    polling = false;
    lastSync = sentAt = offset = 0;
    filter.value = 'all';
    if (dialog.open) dialog.close();
    clearReport();
    controls();
  }
  function clock() {
    if (!report?.fillId || root.hidden) return;
    const seconds = Math.floor((Number(report.elapsedMs || 0) + (report.clockRunning ? Date.now()-received : 0))/1000);
    const pad = n => String(n).padStart(2,'0');
    byId('fill-time').textContent = 'Час роботи · ' + [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(pad).join(':');
  }
  function stats() {
    const d = report;
    const percent = !d.total ? 0 : d.done === d.total ? 100 : Math.min(99, Math.round(d.done*100/d.total));
    byId('fill-state').textContent = labels[d.status] || 'Прогрес';
    byId('fill-done').textContent = 'Опрацьовано ' + d.done + ' із ' + d.total;
    byId('fill-percent').textContent = percent + '%';
    byId('fill-bar').max = d.total || 1;
    byId('fill-bar').value = d.done;
    byId('fill-bar').classList.toggle('photos',d.status === 'finished');
    clock();
    const metrics = [['Запропоновано',d.proposed],['Нових значень',d.created],['Пропущено полів',d.skipped],
      ['До передачі',d.accepted],['Підтверджено',d.published]];
    byId('fill-counts').replaceChildren(...metrics.map(([title, count]) => {
      const cell = make('div');
      cell.append(make('span',title,'muted'),make('b',count ?? 0));
      return cell;
    }));
    byId('team-label').textContent = 'Виконавців у роботі · ' + d.working + ' із ' + d.workerLimit;
    const workers = byId('fill-workers');
    workers.replaceChildren();
    for (const w of d.workers || []) {
      const row = make('div',null,'pf-worker');
      const item = make('div');
      item.append(make('strong',w.title),make('small',w.sku,'muted'));
      row.append(make('b','№' + w.worker), item, make('span',labels[w.activity] || 'У роботі','pf-stage'));
      workers.append(row);
    }
    if (!workers.childElementCount) workers.append(make('p',d.status==='paused' ? 'Черга на паузі.' :
      d.done === d.total ? 'Усі позиції опрацьовано.' : 'Активних резервувань немає.', 'muted'));
  }

  function evidence(field) {
    const row = make('div',null,'pf-field');
    if (field.value && !field.publication) {
      const box = make('input');
      box.type = 'checkbox';
      box.checked = field.accepted;
      box.disabled = report.status !== 'finished';
      box.setAttribute('aria-label',field.label + ' · ' + field.value);
      row.append(box);
    }
    const detail = make('div',null,'pf-value');
    const title = make('div',null,'pf-between');
    title.append(make('b',field.label));
    const created = field.created?.length > 0;
    const status = field.publication ? (field.publication==='running'?'Передається':labels[field.publication]) :
      field.issue ? reasons[field.issue] : created ? 'Нове значення' : field.dictionary ? 'Наявне значення' : 'За шаблоном';
    const tone = field.issue || ['failed','unverified'].includes(field.publication) ? 'problem' :
      created && !field.publication ? 'pf-new' : 'ready';
    title.append(make('span',status,'badge '+tone));
    detail.append(title);
    if (field.scope==='common') detail.append(make('small','Спільна характеристика товару','muted'));
    if (field.currentValue) detail.append(make('small','У Хорошопі · '+field.currentValue,'muted'));
    if (field.value) detail.append(make('strong',field.value));
    else if (field.proposed?.length) detail.append(make('span','Не прийнято · ' + field.proposed.join(', '),'muted'));
    if (created) detail.append(make('small','Додано в довідник · ' + field.created.join(', '),'muted'));
    if (field.evidence) detail.append(make('p',field.evidence,'pf-proof'));
    const links = make('div',null,'pf-links');
    for (const url of field.sources || []) {
      let source;
      try { source = new URL(url); } catch { continue; }
      if (!['http:','https:'].includes(source.protocol) || source.username || source.password) continue;
      const link = make('button',source.hostname + ' ↗');
      link.title = source.href;
      link.onclick = async () => {
        try { await call('ui/open-link',{url:source.href}); }
        catch (error) { note(error.message,true); }
      };
      links.append(link);
    }
    if (field.confidence) links.append(make('small','Впевненість · ' + confidence[field.confidence],'muted'));
    detail.append(links);
    row.append(detail);
    return row;
  }

  function results() {
    const d = report;
    const container = byId('fill-items');
    byId('fill-matched').textContent = '· ' + d.matched;
    byId('fill-range').textContent = (offset+1) + '–' + (offset + d.items.length) + ' із ' + d.matched;
    byId('fill-preview').textContent = 'Перевірити зміни (' + d.accepted + ')';
    byId('fill-scope').textContent = d.status==='finished' ?
      'Усі відібрані поля з усіх сторінок підуть одним запитом незалежно від фільтра.' :
      'Відбір для передачі стане доступним після завершення пошуку.';
    const next = JSON.stringify([d.status,d.reviewRevision,filter.value,offset,d.items]);
    if (next === fingerprint) return;
    fingerprint = next;
    const positions = new Map([...container.querySelectorAll('details')].map(el=>[el.dataset.id,el.open]));
    container.replaceChildren();
    if (!d.items.length) container.append(make('p','За цим фільтром позицій немає.','empty'));
    for (const item of d.items) {
      const card = make('details',null,'pf-item');
      card.dataset.id = item.jobId;
      const heading = make('summary');
      const name = make('span');
      name.append(make('b',item.title),make('small',item.sku,'muted'));
      const count = item.fields.filter(f=>f.value).length;
      heading.append(name, make('span',(labels[item.status] || item.status) +
        (item.fields.length ? ' · ' + count + '/' + item.fields.length : ''),'badge'));
      card.append(heading);
      if (item.skippedExisting) card.append(make('p','Вже заповнено полів · ' + item.skippedExisting,'muted'));
      if (item.lastIssue) card.append(make('p',item.lastIssue,'danger'));
      if (item.activity) card.append(make('p','№'+item.worker+' · '+labels[item.activity],'muted'));
      for (const field of item.fields) {
        const row = evidence(field);
        const box = row.querySelector('input');
        if (box) {
          box.setAttribute('aria-label',item.sku + ' · ' + field.label);
          box.onchange = () => {
            const accepted = box.checked;
            box.checked = field.accepted;
            void review(accepted,item.jobId,field.key);
          };
        }
        card.append(row);
      }
      if (d.status==='finished' && !item.fields.some(f=>f.publication)) {
        const retry = make('button','Повторити пошук','btn pf-retry');
        retry.onclick = () => askRetry(item);
        card.append(retry);
      }
      if (!item.fields.length && !item.activity && !item.lastIssue) {
        card.append(make('p',item.status==='pending'?'Очікує виконавця.':'Немає незаповнених полів для пошуку.','muted'));
      }
      card.open = positions.get(item.jobId) ?? (item === d.items[0] && !!item.fields.length);
      container.append(card);
    }
  }

  async function refresh(silent=false) {
    if (root.hidden || !picker.value || pending || dialog.open || (silent && polling)) return;
    const request = ++generation;
    const selectionId = picker.value;
    polling = true;
    if (!silent) { locked = true; controls(); note('Оновлюємо звіт…'); }
    try {
      const data = await api('fill_status',{selectionId,filter:filter.value,offset});
      if (request !== generation) return;
      if (data.fillId && offset && !data.items.length) {
        offset = Math.max(0,Math.floor((data.matched-1)/15)*15);
        return refresh();
      }
      report = data;
      lastSync = received = Date.now();
      locked = false;
      if (data.fillId) {
        if (data.working || data.status!=='running') sentAt=0;
        stats();
        results();
      }
      if (summary.classList.contains('error') && silent && summary.dataset.actionError) return;
      note(data.fillId ? 'Виконавців ' + data.working + '/' + data.workerLimit + ' · У черзі ' + data.pending +
        ' · Оновлено ' + new Date().toLocaleTimeString('uk-UA') :
        sentAt && Date.now()-sentAt<30000 ? 'Завдання передано координатору Codex.' :
          'Чергу ще не створено. За замовчуванням Codex заповнює порожні характеристики, крім кольору.');
    } catch (error) {
      if (request === generation) {
        locked = true;
        // Do not leave an old selection or a revoked draft visible after a failed read.
        clearReport();
        note(error.message,true);
      }
    } finally {
      if (request === generation) { polling=false; controls(); }
    }
  }
  function context() {
    if (root.hidden) return;
    const content = picker.value ? [{type:'text', text:'Mobile Trend Workspace. Вкладка «Характеристики». Обрана глобальна вибірка Хорошоп '+picker.value+'.'}] : [];
    void call('ui/update-model-context',{content}).catch(()=>{});
  }
  async function show(preferred,live) {
    const selected = preferred || picker.value;
    clear();
    picker.replaceChildren();
    picker.disabled = true;
    note('Читаємо вибірки…');
    const request = generation;
    try {
      const options = await loadOptions();
      if (request !== generation) return;
      picker.replaceChildren(...options);
      picker.value = options.some(o=>o.value===selected) ? selected : '';
      controls();
      context();
      if (!picker.value) {
        note(selected ? 'Вибірка недоступна. Виберіть іншу.' : 'Оберіть глобальну вибірку для перевірки характеристик.');
        return;
      }
      if (live) void loadParameters(0);
      await refresh();
    } catch (error) { if (request===generation) note(error.message,true); }
  }
  async function act(action,after) {
    if (pending || root.hidden || !picker.value || !report || locked) return;
    generation++;
    polling = false;
    pending = true;
    controls();
    delete summary.dataset.actionError;
    let error;
    let result;
    try { result=await action(); }
    catch (e) { error=e; }
    finally { pending=false; controls(); }
    if (!error && after) { after(result); return; }
    if (dialog.open) dialog.close();
    await refresh();
    if (error) {
      summary.dataset.actionError = 'true';
      note(error.message,true);
    }
  }
  async function send() {
    const text = 'Автоматично заповни порожні характеристики вибірки Хорошоп ' + picker.value +
      ' за навичкою Mobile Trend Workspace «horoshop-parameter-fill» з 10 субагентами. ' +
      'Продовжуй лише вільні позиції поточної черги. Підготуй звіт без передачі в магазин.';
    try {
      await call('ui/message',{role:'user',content:[{type:'text',text}]});
      sentAt=Date.now();
    } catch {
      sentAt=0;
      throw new Error('Не вдалося підтвердити запуск у Codex. Перевірте прогрес. Якщо пошук не почався, надішліть у чат «'+text+'»');
    }
  }
  function review(accepted,jobId,key) {
    return act(()=>api('fill_review',{...draft(),accepted,...(jobId?{jobId,key}:{})}));
  }
  function display(title,info,operation,button,handler) {
    byId('fill-dialog-title').textContent=title;
    byId('fill-info').textContent=info;
    warning.textContent='';
    const changes=byId('fill-changes');
    changes.replaceChildren();
    for(const [i,field] of (operation?.changes || []).entries()) {
      const row=make('div',null,'pf-change');
      const result=operation.results?.[i];
      row.append(make('b',field.title),make('small',field.sku+' · '+field.label+(field.scope==='common'?' · Увесь товар':''),'muted'),
        make('span',(field.before || 'Не заповнено')+' → '+field.value));
      if (result && (!operation.delivery || operation.checkedAt)) row.append(make('b',labels[result.status] + (result.status==='failed' ?
        ' · У магазині '+(result.actual || 'порожньо') : ''),result.status==='verified'?'pf-ok':'danger'));
      changes.append(row);
    }
    confirm.hidden = !handler;
    confirm.textContent = button || '';
    confirm.onclick=handler || null;
    if (!dialog.open) dialog.showModal();
    changes.scrollTop = 0;
    byId('fill-close').focus();
  }
  function askRetry(item) {
    const ref = draft();
    display('Повторити пошук?',item.sku+' · '+item.title+'. Попередній звіт цієї позиції буде замінено. '+
      'Інші позиції та додані до довідника значення збережуться.',null,'Повторити пошук',()=>act(async()=>{
      await api('fill_retry',{...ref,jobIds:[item.jobId]});
      offset=0;
      filter.value='all';
      await send();
    }));
  }
  function transferResult(result) {
    if (result.delivery && !result.checkedAt) {
      const message = { sent:'Передано. Результат звіримо під час синхронізації.',
        timeout:'Час очікування вичерпано. Перед повторною передачею звірте значення.',
        rate_limited:'Хорошоп повідомив про ліміт запитів. Дочекайтеся синхронізації.',
        unknown:'Результат невідомий. Перед повторною передачею звірте значення.' };
      display('Результат передачі',message[result.delivery],result,'Перевірити в Хорошопі',
        ()=>act(()=>api('verify',{operationId:result.operationId}),transferResult));
      return;
    }
    display('Результат перевірки','Підтверджено '+
      result.results.filter(f=>f.status==='verified').length+' із '+result.changes.length,result);
  }
  function preview(op) {
    if (op.status==='unchanged') {
      display('Змін немає','Усі вибрані значення збігаються з локальними даними.',null);
      return;
    }
    const id=op.operationId;
    display('Перевірте передачу',op.selectionName+' · Змін '+op.changes.length+
      ' · Один імпорт · Порівняно з локальними даними · Перегляд чинний до '+new Date(op.expiresAt).toLocaleTimeString('uk-UA'),
    op,'Підтвердити й передати в Хорошоп',()=>act(async()=>{
      if (Date.parse(op.expiresAt)<=Date.now()) throw new Error('Строк перегляду минув. Перевірте зміни знову.');
      warning.textContent='Передаємо всі зміни одним запитом…';
      try { return await api('publish',{operationId:id,confirm:true}); }
      catch (error) { throw new Error(error.message+' Перевірте результат перед наступною передачею. Автоматичного повтору не буде.', {cause:error}); }
    },transferResult));
  }
  dialog.oncancel = e=>{ if (pending) e.preventDefault(); };
  byId('fill-close').onclick=()=>dialog.close();
  dialog.onclose=()=>{ confirm.onclick=null; if (!root.hidden && !polling) void refresh(); };
  start.onclick=()=>act(async()=>{
    if (report.fillId && report.done===report.total) return api('fill_control',{...run(),action:'finish'});
    if (report.status==='paused') await api('fill_control',{...run(),action:'resume'});
    await send();
  });
  pause.onclick=()=>act(()=>api('fill_control',{...run(),action:'pause'}));
  byId('fill-preview').onclick=()=>act(()=>api('fill_preview',draft()),preview);
  byId('fill-all').onclick=()=>review(true);
  byId('fill-none').onclick=()=>review(false);
  byId('fill-prev').onclick=()=>{ offset=Math.max(0,offset-15); void refresh(); };
  byId('fill-next').onclick=()=>{ offset=report.nextOffset; void refresh(); };
  filter.onchange=()=>{ offset=0; void refresh(); };
  picker.onchange=()=>{
    clear(); context();
    if (picker.value) void refresh();
    else note('Оберіть глобальну вибірку.');
  };
  byId('fill-progress').onclick=()=>picker.value ? refresh() : show();
  byId('fill-current').onclick=()=>loadParameters(0);
  for (const button of ['edit-parameters','fill-parameters']) byId(button).onclick=()=>{
    if (!picker.value || !safeUrl(workspace())) return;
    const url = new URL('/tools/horoshop-modification-parameters',workspace());
    url.searchParams.set('globalSelection',picker.value);
    if (button==='fill-parameters') url.searchParams.set('tab','fill');
    void openLink(url.href);
  };
  window.setInterval(()=>{
    if (root.hidden || document.hidden || !picker.value || pending || dialog.open) return;
    clock();
    const interval = report?.status==='running' || sentAt ? 5000 : 15000;
    if (!polling && Date.now()-lastSync >= interval) {
      lastSync=Date.now();
      void refresh(true);
    }
  },1000);
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden && !root.hidden) void refresh(true);
  });
  return {show,hide:clear,busy:()=>pending || dialog.open};
}
