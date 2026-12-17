(function () {
  const prefix='simax.web.worktop.panel.';
  for (const panel of document.querySelectorAll('[data-worktop-panel]')) {
    const key=prefix+panel.id;
    try {
      const saved=localStorage.getItem(key);
      if (saved==='open'||saved==='closed') panel.open=saved==='open';
    } catch (error) { /* The native control works when storage is unavailable. */ }
    panel.addEventListener('toggle',()=>{
      try { localStorage.setItem(key,panel.open?'open':'closed'); }
      catch (error) { /* The current page retains the selected state. */ }
    });
  }
})();
