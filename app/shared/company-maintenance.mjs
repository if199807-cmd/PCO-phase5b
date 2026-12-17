import {openBackupState} from './backup-state.mjs';
import {createBackupService} from './backup-service.mjs';
import {backupRoutes} from './backup-routes.mjs';
import {recoverInterrupted} from './restore-service.mjs';

/** Bind backup history, scheduling and restore to one company's local data directory. */
export function createLocalCompanyMaintenance({dataRoot,tenantContext},options){
  const getBackend=()=>{
    const backend=options.getBackend();
    if(backend&&backend.tenantContext!==tenantContext)throw new Error('备份服务的企业数据库上下文不匹配');
    return backend;
  };
  const store=openBackupState(dataRoot);
  const service=createBackupService({...options,getBackend,root:dataRoot,store});
  return {
    async recoverOnStart(){
      await recoverInterrupted(dataRoot,store);
      service.markInterrupted();
    },
    handle:backupRoutes({getBackend,service,store,tenantContext}),
    canManage:tenantContext.canManageBackups,
    tick:service.tick,
  };
}
