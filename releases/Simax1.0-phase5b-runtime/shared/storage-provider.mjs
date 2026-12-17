import {mkdirSync,readFileSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

/** Local StorageProvider, bound to the company at server startup. */
export function createLocalStorageProvider(tenantContext,dataRoot){
  const directory=join(dataRoot,'files');
  function filename(id){
    if(typeof id!=='string'||!id||id==='.'||id==='..'||/[\\/:*\x00-\x1f]/.test(id))
      throw new Error('无效的附件标识');
    return join(directory,id);
  }
  return Object.freeze({
    tenantContext,directory,
    initialize(){mkdirSync(directory,{recursive:true});},
    read(id){return readFileSync(filename(id));},
    create(id,bytes){writeFileSync(filename(id),bytes,{flag:'wx'});},
    remove(id){unlinkSync(filename(id));},
  });
}
