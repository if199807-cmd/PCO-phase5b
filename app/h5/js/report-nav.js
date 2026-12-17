document.addEventListener('DOMContentLoaded',async()=>{
  const nav=document.querySelector('.web-nav[data-current]');
  const auth=window.SIMAX_AUTH;
  const user=await auth.refresh().catch(()=>null);
  if(!user||user.mustChangePassword)return;
  for(const link of document.querySelectorAll('.shortcuts a')){
    const moduleKey=window.SimaxModules.pages[link.getAttribute('href')];
    if(moduleKey&&!auth.can(user,moduleKey))link.remove();
  }
  const links=nav.querySelector('.web-links');
  for(const item of auth.MODULES){
    if(!auth.can(user,item.k))continue;
    const link=document.createElement('a');
    link.href=item.file;
    link.textContent=item.nm;
    if(item.k===nav.dataset.current)link.setAttribute('aria-current','page');
    links.append(link);
  }
  for(const select of document.querySelectorAll('main select')){
    const describe=()=>{select.title=Array.from(select.selectedOptions,o=>o.text).join('、');};
    select.addEventListener('change',describe);
    select.addEventListener('mouseenter',describe);
    describe();
  }
});
