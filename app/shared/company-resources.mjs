import {resolve} from 'node:path';
import {createSingleCompanyTenantContext} from './tenant-context.mjs';
import {createSQLiteDatabaseProvider} from './database-provider.mjs';
import {createLocalStorageProvider} from './storage-provider.mjs';

/** Resolve the single company's resources from deployment configuration, before any request. */
export function createLocalCompanyResources(directory){
  const dataRoot=resolve(directory);
  const tenantContext=createSingleCompanyTenantContext();
  return Object.freeze({
    dataRoot,tenantContext,
    database:createSQLiteDatabaseProvider(tenantContext,dataRoot),
    storage:createLocalStorageProvider(tenantContext,dataRoot),
  });
}
