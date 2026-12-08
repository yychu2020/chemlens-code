import {readingPaperKey,readingStatuses,validateReadingLists} from './reading-lists.js';

export function createReadingLists({getAccess,getPaper,displayTitle,esc,modal,toast,refresh,returnToPaper}) {
  let owner = '', snapshot = null, loading = null, problem = '', selected = '', status = '';

  function syncOwner() {
    const current = getAccess();
    const key = current.authenticated && !current.staticReader ? current.userStorageKey : '';
    if (key !== owner) {
      owner = key || '';
      snapshot = loading = null;
      problem = selected = status = '';
    }
    return owner;
  }

  async function request(options) {
    const response = await fetch('/api/reading-lists',{credentials:'same-origin',signal:AbortSignal.timeout(15000),...options});
    const data = await response.json();
    if (!response.ok) {
      const error = Error(data.error?.message || '专题读取失败。');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function load() {
    const who = syncOwner();
    if (!who) return Promise.resolve();
    if (snapshot) return Promise.resolve(snapshot);
    if (loading) return loading;
    loading = request().then(value => {
      if (syncOwner() === who) { snapshot = value; problem = ''; }
      return value;
    }).catch(error => {
      if (syncOwner() === who) problem = error.message;
    }).finally(() => {
      if (syncOwner() === who) { loading = null; refresh(); }
    });
    return loading;
  }

  function activeList() { return snapshot?.lists.find(list => list.id === selected); }

  function filter(papers) {
    syncOwner();
    const list = activeList();
    if (!list) return papers;
    const members = new Set(list.papers.filter(member => !status || member.status === status).map(member => member.key));
    return papers.filter(paper => members.has(readingPaperKey(paper)) || members.has('paper:'+paper.id));
  }

  function controls() {
    if (!syncOwner()) return '';
    if (!snapshot) {
      if (!problem) void load();
      return problem ? `<button class="button secondary" data-action="reading-reload">重新读取专题</button><span class="helper" role="status">${esc(problem)}</span>` : '<span class="helper" role="status">正在读取专题…</span>';
    }
    const list = activeList();
    return `<label class="library-tool-field">专题 <select class="select" id="reading-list-filter"><option value="">全部专题</option>${snapshot.lists.map(item => `<option value="${esc(item.id)}" ${item===list?'selected':''}>${esc(item.name)}</option>`).join('')}</select></label>
      ${list?`<label class="library-tool-field">阅读状态 <select class="select" id="reading-status-filter"><option value="">全部状态</option>${Object.entries(readingStatuses).map(([key,label])=>`<option value="${key}" ${key===status?'selected':''}>${label}</option>`).join('')}</select></label>
      <button class="button secondary" data-action="reading-manage" data-id="${esc(list.id)}">管理专题</button>`:''}
      <button class="button secondary" data-action="reading-manage">新建专题</button>`;
  }

  const memberFor = (list,paper) => list.papers.find(member => member.key === readingPaperKey(paper) || member.key === 'paper:'+paper.id);

  function badges(paper) {
    if (!syncOwner() || !snapshot) return '';
    return snapshot.lists.map(list => {
      const member = memberFor(list,paper);
      return member ? `<span class="tag">${esc(list.name)} · ${readingStatuses[member.status]}</span>` : '';
    }).join('');
  }

  async function save(lists, form, next) {
    const who = syncOwner();
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    try {
      const updated = await request({method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({revision:snapshot.revision,lists:validateReadingLists(lists)})});
      if (syncOwner() !== who) return;
      snapshot = updated;
      if (form.isConnected) next();
      refresh();
      toast('专题已保存');
    } catch (error) {
      if (error.status === 409 && syncOwner() === who) { snapshot = null; void load(); }
      if (form.isConnected) form.querySelector('[role=status]').textContent = error.message;
    } finally {
      if (form.isConnected) button.disabled = false;
    }
  }

  async function openMembership(id) {
    if (!syncOwner()) return;
    const p = getPaper(id);
    if (!p) return;
    const originalDialog = document.querySelector('#modal .dialog');
    const data = await load();
    if (originalDialog !== document.querySelector('#modal .dialog')) return;
    if (!data) return toast(problem || '专题暂不可用，请稍后重试。');
    const key = readingPaperKey(p);
    modal('专题与阅读状态',`<form id="reading-membership-form">
      <p>${esc(displayTitle(p))}</p>
      ${data.lists.map(list=>`<label class="field"><span>${esc(list.name)}</span><select class="select" name="${esc(list.id)}"><option value="">未加入</option>${Object.entries(readingStatuses).map(([value,label])=>`<option value="${value}" ${memberFor(list,p)?.status===value?'selected':''}>${label}</option>`).join('')}</select></label>`).join('')}
      <label class="field"><span>加入新专题（可选）</span><input class="input" name="newName" maxlength="60" placeholder="例如 OER 表面重构"></label>
      <p class="helper" role="status"></p><div class="dialog-footer"><button type="submit" class="button primary">保存阅读状态</button></div></form>`,{kind:'reading-membership'});
    const form = document.querySelector('#reading-membership-form');
    form.onsubmit = event => {
      event.preventDefault();
      if (snapshot !== data) { form.querySelector('[role=status]').textContent = '专题已更新，请重新打开。'; return; }
      const values = new FormData(form);
      const lists = data.lists.map(list => {
        const members = list.papers.filter(member=>member.key!==key && member.key!=='paper:'+p.id);
        const value = values.get(list.id);
        return {...list,papers:value?[...members,{key,status:value}]:members};
      });
      const name = values.get('newName').trim();
      if (name) lists.push({id:crypto.randomUUID(),name,papers:[{key,status:'unread'}]});
      return save(lists,form,()=>originalDialog?.classList.contains('paper-dialog')?returnToPaper(id):document.querySelector('#modal [data-action=close]')?.click());
    };
  }

  function manage(id) {
    const data = snapshot, list = data?.lists.find(item=>item.id===id);
    if (!data) return;
    modal(list?'管理专题':'新建专题',`<form id="reading-manage-form">
      <label class="field"><span>专题名称</span><input class="input" name="name" value="${esc(list?.name||'')}" maxlength="60" required autofocus></label>
      ${list?'<label><input type="checkbox" name="remove"> 删除此专题及其阅读状态</label>':''}
      <p class="helper" role="status"></p><div class="dialog-footer"><button type="submit" class="button primary">保存</button></div></form>`,{kind:'reading-manage'});
    const form = document.querySelector('#reading-manage-form');
    form.onsubmit = event => {
      event.preventDefault();
      if (snapshot !== data) { form.querySelector('[role=status]').textContent = '专题已更新，请重新打开。'; return; }
      const name = form.elements.name.value.trim(), remove = form.elements.remove?.checked;
      const item = {id:list?.id || crypto.randomUUID(),name,papers:list?.papers || []};
      const lists = list ? data.lists.flatMap(entry=>entry.id===id?(remove?[]:[item]):[entry]) : [...data.lists,item];
      return save(lists,form,()=>{
        selected = remove ? '' : item.id;
        status = '';
        document.querySelector('#modal [data-action=close]')?.click();
      });
    };
  }

  function bind(root) {
    root.querySelector('#reading-list-filter')?.addEventListener('change',event=>{ selected=event.target.value; status=''; refresh(); root.querySelector('#reading-list-filter')?.focus(); });
    root.querySelector('#reading-status-filter')?.addEventListener('change',event=>{ status=event.target.value; refresh(); root.querySelector('#reading-status-filter')?.focus(); });
  }

  return {controls,filter,badges,load,bind,manage,openMembership};
}
