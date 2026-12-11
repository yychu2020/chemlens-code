export function attachPaperSourcePane(root,paper,{getPaperBlob,getPDF}) {
  const pane = root.querySelector('#paper-source-pane');
  const content = root.querySelector('#paper-analysis-pane');
  const viewport = pane.querySelector('.paper-source-viewport');
  const canvas = pane.querySelector('canvas');
  const message = pane.querySelector('[role=status]');
  const previous = pane.querySelector('[data-page-prev]');
  const next = pane.querySelector('[data-page-next]');
  const input = pane.querySelector('input');
  const total = pane.querySelector('[data-page-total]');
  const tabs = root.querySelectorAll('[data-paper-pane]');
  let doc, load, render, closed = false, page = 1, generation = 0, displayed = '';

  function select(name) {
    root.dataset.paperPane = name;
    for (const tab of tabs) tab.setAttribute('aria-selected',String(tab.dataset.paperPane===name));
    if (name === 'source') void paint();
  }

  async function paint() {
    if (closed || !viewport.clientWidth || !input) return;
    if (!load) load = (async () => {
      const blob = await getPaperBlob(paper);
      if (closed) return;
      if (!blob) throw Error('文献库中暂未保存原 PDF。');
      const pdf = await getPDF(new Uint8Array(await blob.arrayBuffer()));
      if (closed) { await pdf.loadingTask.destroy(); return; }
      doc = pdf;
      input.max = doc.numPages;
      total.textContent = doc.numPages;
    })();
    const token = ++generation;
    try {
      await load;
      if (closed || token !== generation || !viewport.clientWidth || !doc) return;
      page = Math.max(1, Math.min(doc.numPages,page));
      const width = Math.max(100,viewport.clientWidth-24);
      const signature = page+':'+width;
      if (displayed === signature && !render) return;
      if (render) {
        const task = render;
        task.cancel();
        await task.promise.catch(()=>{});
        if (render === task) render = null;
      }
      const source = await doc.getPage(page);
      if (closed || token !== generation) return;
      const ratio = Math.min(devicePixelRatio || 1,2);
      const size = source.getViewport({scale:width/source.getViewport({scale:1}).width});
      const buffer = document.createElement('canvas');
      buffer.width = Math.ceil(size.width*ratio);
      buffer.height = Math.ceil(size.height*ratio);
      const task = render = source.render({canvasContext:buffer.getContext('2d'),viewport:size,
        transform:ratio===1?null:[ratio,0,0,ratio,0,0]});
      await task.promise;
      if (render === task) render = null;
      if (closed || token !== generation) return;
      canvas.width = buffer.width;
      canvas.height = buffer.height;
      canvas.style.width = size.width+'px';
      canvas.style.height = size.height+'px';
      canvas.getContext('2d').drawImage(buffer,0,0);
      displayed = signature;
      input.value = page;
      previous.disabled = page === 1;
      next.disabled = page === doc.numPages;
      message.hidden = true;
      canvas.hidden = false;
    } catch (error) {
      if (closed || token !== generation || error.name === 'RenderingCancelledException') return;
      message.textContent = '原文预览暂不可用。'+error.message;
      message.hidden = false;
    }
  }

  function jump(value) {
    page = Math.max(1, Math.trunc(Number(value)) || 1);
    viewport.scrollTop = 0;
    if (root.dataset.paperPane !== 'source') select('source');
    else void paint();
  }

  for (const tab of tabs) tab.onclick = () => select(tab.dataset.paperPane);
  content.addEventListener('click',event=>{
    const link = event.target.closest('[data-evidence-page]');
    if (link) jump(link.dataset.evidencePage);
  });
  if (input) {
    input.onchange = () => jump(input.value);
    previous.onclick = () => jump(page-1);
    next.onclick = () => jump(page+1);
    input.disabled = false;
  }
  let lastWidth=-1;
  const observer = new ResizeObserver(()=>{if(viewport.clientWidth!==lastWidth){lastWidth=viewport.clientWidth;void paint();}});
  if (input) observer.observe(viewport);
  return () => {
    closed = true;
    observer.disconnect();
    render?.cancel();
    if (doc) void doc.loadingTask.destroy().catch(()=>{});
  };
}
