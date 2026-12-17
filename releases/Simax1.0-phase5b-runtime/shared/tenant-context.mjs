export function isCompanyRole(role){
  return role==='admin'||role==='employee';
}

/**
 * Bind this process to its one company. Existing SQLite partition values
 * identify legacy rows within that company and must survive upgrades.
 */
export function createSingleCompanyTenantContext({applicationPartition=process.env.SIMAX_APPLICATION_TENANT||'default'}={}){
  const tenantId='default',ownerPartition='default';
  const issued=new WeakSet();
  return Object.freeze({
    tenantId,ownerPartition,applicationPartition,
    // Call only with the user returned by server-side session verification.
    fromAuthenticatedUser(user){
      if(!isCompanyRole(user.role))throw new Error('不支持的企业账号角色');
      const context=Object.freeze({tenantId,principal:Object.freeze({
        kind:'company-user',userId:user.id,role:user.role,dataPartition:user.tenant,
      })});
      issued.add(context);
      return context;
    },
    canManageBackups(context){
      return issued.has(context)&&context.principal.role==='admin'&&context.principal.dataPartition===ownerPartition;
    },
  });
}
