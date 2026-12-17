(function(){
  'use strict';
  async function guard(){
    const auth=window.SIMAX_AUTH;
    const user=await auth.guardPage('board');
    if(!user)return null;
    document.getElementById('boardMain').style.display='';
    document.getElementById('boardExport').style.display='';
    return {mode:'staff',account:{id:user.id,phone:user.phone||'',projectIds:[],name:user.name}};
  }
  window.SIMAX_BOARD_AUTH={guard,logout:()=>window.SIMAX_AUTH.logout()};
})();
