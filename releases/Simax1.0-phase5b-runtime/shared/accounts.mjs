import {randomUUID,randomBytes,timingSafeEqual,createHash,scryptSync} from 'node:crypto';
import passwordPolicy from '../h5/js/account-forms.js';
import {assignable,actions,modulesFor,actionsFor} from './account-permissions.mjs';
import {isCompanyRole} from './tenant-context.mjs';

const usernameRule=/^[a-zA-Z0-9_.-]{3,64}$/;
const phoneRule=/^1\d{10}$/;
const digest=value=>createHash('sha256').update(value).digest('hex');
const now=()=>new Date().toISOString();
const sessionLife=8*3600000;
const limitedLife=15*60000;
const stateMessages={
  pending_approval:'账号正在等待管理员审批。',
  needs_info:'申请需要补充资料。',
  rejected:'员工申请未通过。',
  disabled:'账号已禁用，请联系管理员。',
};

export function accountsService({tenantContext,get,all,run,transaction,audit,fail,body,send,requireRow}){
  const find=(tenant,id)=>get('SELECT * FROM users WHERE tenant=? AND id=?',tenant,id);
  const limits=new Map();
  function rate(key,max,window){
    const time=Date.now();
    if(limits.size>1000){
      for(const [name,entry] of limits)if(entry.until<=time)limits.delete(name);
      if(limits.size>=5000&&!limits.has(key))fail(429,'操作过于频繁，请稍后再试');
    }
    const previous=limits.get(key);
    const entry=previous?.until>time?previous:{count:0,until:time+window};
    if(++entry.count>max)fail(429,'操作过于频繁，请稍后再试');
    limits.set(key,entry);
  }
  function field(data,key,max,required=false){
    if(data[key]!=null&&typeof data[key]!=='string')fail(400,'资料格式不正确');
    const value=String(data[key]||'').trim();
    if(value.length>max||required&&!value)fail(400,'请检查必填资料和字数限制');
    return value;
  }
  function profile(data,required=false){
    const phone=field(data,'phone',11,required);
    if(phone&&!phoneRule.test(phone))fail(400,'请输入有效的 11 位手机号');
    return {displayName:field(data,'displayName',80,required),phone,
      department:field(data,'department',80),position:field(data,'position',80)};
  }
  function application(data){
    return {...profile(data,true),applicationReason:field(data,'applicationReason',1000),requestedCustomers:field(data,'requestedCustomers',500)};
  }
  const hashed=(password,salt)=>scryptSync(password,salt,64).toString('hex');
  function passwordHash(password){
    if(!passwordPolicy.valid(password))fail(400,passwordPolicy.message);
    const salt=randomBytes(24).toString('hex');
    return {salt,hash:hashed(password,salt)};
  }
  function confirmPassword(data){
    if(!passwordPolicy.valid(data.password))fail(400,passwordPolicy.message);
    if(data.password!==data.confirmPassword)fail(400,'两次输入的新密码不一致。');
  }
  function credentials(data){
    const username=String(data.username||'');
    if(!usernameRule.test(username)||!passwordPolicy.valid(data.password))fail(401,'账号或密码错误');
    const user=get('SELECT * FROM users WHERE username=?',username);
    const candidate=Buffer.from(hashed(data.password,user?.salt||'simax-password-check-placeholder'),'hex');
    if(!timingSafeEqual(candidate,Buffer.from(user?.password||'0'.repeat(128),'hex'))||!user||!isCompanyRole(user.role))
      fail(401,'账号或密码错误');
    return user;
  }
  function history(tenant,subject,actor,event,data={}){
    run('INSERT INTO account_history(tenant,subject,actor,event,at,data) VALUES(?,?,?,?,?,?)',tenant,subject,actor,event,now(),JSON.stringify(data));
  }
  function publicUser(u,admin=false){
    const payload={id:u.id,username:u.username,displayName:u.display_name||u.username,role:u.role,tenant:u.tenant,
      status:u.status,customerIds:JSON.parse(u.customers),modulePermissions:u.role==='admin'?[...assignable]:modulesFor(u),
      actionPermissions:u.role==='admin'?Object.fromEntries([...assignable].map(module=>[module,[...actions]])):actionsFor(u),mustChangePassword:!!u.must_change_password,permissionVersion:u.permission_version};
    if(!admin){payload.phone=u.phone;return payload;}
    return {...payload,phone:u.phone,department:u.department,position:u.position,createdBy:u.created_by,createdAt:u.created_at,
      updatedAt:u.updated_at,lastLoginAt:u.last_login_at,reviewedAt:u.reviewed_at,reviewedBy:u.reviewed_by,
      reviewNote:u.review_note,source:u.source,application:u.application_data?JSON.parse(u.application_data):null};
  }
  function permissionData(actor,data,{customerIds=[],modulePermissions=[],actionPermissions={}}={}){
    const customers=data.customerIds??customerIds,modules=data.modulePermissions??modulePermissions,operations=data.actionPermissions??actionPermissions;
    if(!Array.isArray(customers)||customers.length>1000||customers.some(id=>typeof id!=='string'))fail(400,'客户授权格式无效');
    if(!Array.isArray(modules)||modules.some(module=>!assignable.has(module)))fail(400,'存在无效模块编号');
    if(!operations||Array.isArray(operations)||typeof operations!=='object')fail(400,'操作授权格式无效');
    const scoped=[...new Set(customers)],grants=[...new Set(modules)],result={};
    for(const id of scoped)requireRow(actor,'customers',id);
    for(const module of Object.keys(operations))if(!grants.includes(module))fail(400,'操作权限只能授予选中的模块');
    for(const module of grants){
      const values=operations[module]??['view'];
      if(!Array.isArray(values)||values.some(action=>!actions.has(action))||!values.includes('view'))fail(400,'操作权限无效，选中的模块须包含查看权限');
      result[module]=[...new Set(values)];
    }
    return {customers:scoped,modules:grants,operations:result};
  }
  function requireFreshPhone(tenant,phone,excluded=''){
    if(get("SELECT 1 FROM users WHERE tenant=? AND phone=? AND id<>? AND source='self' AND created_at>=?",tenant,phone,excluded,
      new Date(Date.now()-10*60000).toISOString()))fail(429,'该手机号近期已提交申请，请稍后再试');
  }
  function addUser(tenant,data,{role='employee',status='active',source='admin',actor=null,grants,details=null}={}){
    const username=field(data,'username',64,true);
    if(!usernameRule.test(username))fail(400,'用户名须为 3 至 64 位字母、数字、点、横线或下划线');
    if(get('SELECT 1 FROM users WHERE username=?',username))fail(409,'该用户名已被使用或已提交申请');
    const info=details||profile(data),secret=passwordHash(data.password),id=randomUUID(),at=now();
    run(`INSERT INTO users(id,tenant,username,salt,password,role,customers,display_name,phone,department,position,status,module_permissions,
      action_permissions,must_change_password,created_by,created_at,updated_at,source,application_data) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,tenant,username,secret.salt,secret.hash,role,JSON.stringify(grants?.customers||[]),info.displayName,info.phone,info.department,info.position,
      status,JSON.stringify(grants?.modules||[]),JSON.stringify(grants?.operations||{}),
      Number(source==='admin'&&role==='employee'||source==='legacy'),actor,at,at,source,details?JSON.stringify(details):null);
    history(tenant,id,actor||id,'account.create',{source,status,application:details});
    return find(tenant,id);
  }
  function bootstrap(username,password){
    transaction(()=>{
      if(!get('SELECT 1 FROM users LIMIT 1')&&password)
        addUser(tenantContext.ownerPartition,{username,password},{role:'admin',source:'bootstrap'});
    });
  }
  function cookie(req){return /(?:^|;\s*)simax_session=([\w-]+)/.exec(req.headers.cookie||'')?.[1]||'';}
  function setSession(res,value,age){
    res.setHeader('Set-Cookie','simax_session='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+age+
      (process.env.SIMAX_SECURE_COOKIE==='1'?'; Secure':''));
  }
  function sessionFor(req,{allowRestricted=false}={}){
    const token=cookie(req);
    const u=get('SELECT users.* FROM sessions JOIN users ON users.id=sessions.user_id WHERE token=? AND expiry>?',digest(token),Date.now());
    if(!u||u.status!=='active'||!isCompanyRole(u.role))fail(401,'请先登录共享系统');
    if(!allowRestricted&&u.must_change_password)fail(403,'请先修改初始密码','password_change_required');
    u.customerIds=JSON.parse(u.customers);
    return {token,u,context:tenantContext.fromAuthenticatedUser(u)};
  }
  function requireAdmin(actor){if(actor.role!=='admin')fail(403,'需要管理员权限');}
  function reauthenticate(actor,password){
    requireAdmin(actor);
    rate('restore-password:'+actor.id,5,60000);
    const verified=credentials({username:actor.username,password});
    if(verified.id!==actor.id||verified.status!=='active'||verified.must_change_password)
      fail(401,'账号验证失败，请重新登录');
  }
  function revoke(user){run('DELETE FROM sessions WHERE user_id=?',user.id);}
  function updatePassword(user,password,event,actor=user.id){
    const secret=passwordHash(password);
    transaction(()=>{
      run('UPDATE users SET salt=?,password=?,must_change_password=?,updated_at=?,permission_version=permission_version+1 WHERE id=?',
        secret.salt,secret.hash,Number(event==='password.reset'),now(),user.id);
      revoke(user);history(user.tenant,user.id,actor,event);
    });
  }
  function statusView(user){
    return {status:user.status,message:stateMessages[user.status]||'账号已通过审批。',reviewNote:user.review_note,
      application:user.application_data?JSON.parse(user.application_data):null};
  }
  async function publicRoute(req,res,kind,id){
    const method=req.method,address=req.socket.remoteAddress||'';
    if(kind==='login'&&method==='POST'){
      const data=await body(req,8192);
      rate('login:'+address,40,60000);
      rate('login-name:'+String(data.username||'').slice(0,64),10,60000);
      const user=credentials(data);
      if(user.status!=='active')fail(403,stateMessages[user.status]||'账号无法登录。',user.status,{reviewNote:user.review_note});
      const token=randomBytes(32).toString('base64url'),lifetime=user.must_change_password?limitedLife:sessionLife;
      transaction(()=>{
        run('DELETE FROM sessions WHERE expiry<=?',Date.now());
        run('INSERT INTO sessions VALUES(?,?,?)',digest(token),user.id,Date.now()+lifetime);
        run('UPDATE users SET last_login_at=? WHERE id=?',now(),user.id);
        history(user.tenant,user.id,user.id,'session.login',{restricted:!!user.must_change_password});
      });
      setSession(res,token,lifetime/1000);send(res,200,publicUser(user));return true;
    }
    if(kind==='logout'&&method==='POST'){
      run('DELETE FROM sessions WHERE token=?',digest(cookie(req)));
      setSession(res,'',0);send(res,200,{ok:true});return true;
    }
    if(kind==='employee-applications'&&!id&&method==='POST'){
      rate('apply:'+address,6,10*60000);
      const data=await body(req,8192),details=application(data),tenant=tenantContext.applicationPartition;
      confirmPassword(data);
      if(!get("SELECT 1 FROM users WHERE tenant=? AND role='admin' AND status='active'",tenant))fail(503,'当前公司尚未开通员工申请');
      const user=transaction(()=>{
        requireFreshPhone(tenant,details.phone);
        return addUser(tenant,data,{status:'pending_approval',source:'self',details});
      });
      send(res,201,{id:user.id,status:user.status});return true;
    }
    if(kind==='employee-applications'&&id==='me'&&['POST','PUT'].includes(method)){
      rate('application-status:'+address,20,60000);
      const data=await body(req,8192),user=credentials(data);
      if(!user.application_data)fail(404,'未找到该账号的员工申请');
      if(method==='POST'){send(res,200,statusView(user));return true;}
      if(user.status!=='needs_info')fail(409,'只有需要补充资料的申请可以重新提交');
      const details=application(data);
      transaction(()=>{
        if(details.phone!==user.phone)requireFreshPhone(user.tenant,details.phone,user.id);
        const change=run(`UPDATE users SET status='pending_approval',display_name=?,phone=?,department=?,position=?,application_data=?,
          updated_at=?,permission_version=permission_version+1 WHERE id=? AND status='needs_info'`,details.displayName,details.phone,
          details.department,details.position,JSON.stringify(details),now(),user.id);
        if(!change.changes)fail(409,'申请状态已更新，请重新查询');
        history(user.tenant,user.id,user.id,'application.resubmit',details);
      });
      send(res,200,{status:'pending_approval'});return true;
    }
    return false;
  }
  async function privateRoute(req,res,actor,kind,id,action){
    const method=req.method,{tenant}=actor;
    if(kind==='me'&&method==='GET'){send(res,200,publicUser(actor));return true;}
    if(kind==='password'&&method==='POST'){
      const data=await body(req,8192);
      const {u:user}=sessionFor(req,{allowRestricted:true});
      rate('password:'+actor.id,10,60000);
      credentials({username:user.username,password:data.currentPassword});
      confirmPassword(data);
      if(data.password===data.currentPassword)fail(400,'新密码须与当前密码不同');
      updatePassword(user,data.password,'password.change');setSession(res,'',0);send(res,200,{ok:true});return true;
    }
    if(actor.must_change_password)fail(403,'请先修改初始密码','password_change_required');
    if(kind==='staff-directory'&&method==='GET'){
      const staff=all("SELECT id,username,display_name,role,customers FROM users WHERE tenant=? AND status='active' ORDER BY username",tenant)
        .filter(user=>actor.role==='admin'||user.id===actor.id||JSON.parse(user.customers).some(customer=>actor.customerIds.includes(customer)))
        .map(({id,username,display_name,role})=>({id,username,displayName:display_name,role}));
      send(res,200,staff);return true;
    }
    if(kind==='users'||kind==='employee-applications'||kind==='legacy-accounts')requireAdmin(actor);
    if(kind==='employee-applications'){
      if(id==='summary'&&method==='GET'){
        const count=get("SELECT count(*) AS pending FROM users WHERE tenant=? AND status='pending_approval' AND application_data IS NOT NULL",tenant);
        send(res,200,count);return true;
      }
      if(!id&&method==='GET'){
        const records=all('SELECT * FROM users WHERE tenant=? AND application_data IS NOT NULL ORDER BY created_at DESC,id',tenant)
          .map(user=>publicUser(user,true));
        send(res,200,records);return true;
      }
      const user=find(tenant,id);
      if(!user?.application_data||user.role!=='employee')fail(404,'找不到申请');
      if(!action&&method==='GET'){
        send(res,200,{user:publicUser(user,true),history:accountHistory(user)});return true;
      }
      const decisions={approve:'active',reject:'rejected','needs-info':'needs_info'};
      if(method==='POST'&&Object.hasOwn(decisions,action)){
        const data=await body(req,32768),next=decisions[action],note=field(data,'reviewNote',1000,action!=='approve');
        transaction(()=>{
          const current=find(tenant,id);
          if(current.status!=='pending_approval'||current.permission_version!==data.permissionVersion)fail(409,'申请状态已更新，请刷新后重试');
          const grants=action==='approve'?permissionData(actor,data):{customers:[],modules:[],operations:{}};
          run(`UPDATE users SET status=?,customers=?,module_permissions=?,action_permissions=?,reviewed_by=?,reviewed_at=?,
            review_note=?,updated_at=?,permission_version=permission_version+1 WHERE tenant=? AND id=?`,
            next,JSON.stringify(grants.customers),JSON.stringify(grants.modules),JSON.stringify(grants.operations),actor.id,now(),note,now(),tenant,id);
          history(tenant,id,actor.id,'application.'+action,{note,previous:current.status,next,grants});
          audit(actor,'application.'+action,id);
        });
        send(res,200,publicUser(find(tenant,id),true));return true;
      }
    }
    if(kind==='users'){
      if(!id&&method==='GET'){
        send(res,200,all("SELECT * FROM users WHERE tenant=? AND status IN ('active','disabled') ORDER BY username",tenant).map(user=>publicUser(user,true)));return true;
      }
      if(!id&&method==='POST'){
        const data=await body(req,32768);
        if(data.role&&data.role!=='employee')fail(400,'只能从员工管理创建员工账号');
        confirmPassword(data);
        const user=transaction(()=>{
          const record=addUser(tenant,data,{actor:actor.id,grants:permissionData(actor,data)});
          audit(actor,'user.create',record.id);return record;
        });
        send(res,201,publicUser(user,true));return true;
      }
      const employee=find(tenant,id);
      if(!employee||employee.role!=='employee'||!['active','disabled'].includes(employee.status))fail(404,'找不到正式员工');
      if(method==='GET'&&action==='history'){
        send(res,200,{account:accountHistory(employee),operations:all('SELECT action,target,at FROM audit WHERE tenant=? AND actor=? ORDER BY id DESC LIMIT 200',tenant,id)});return true;
      }
      if(method==='POST'&&action==='revoke'){
        transaction(()=>{revoke(employee);history(tenant,id,actor.id,'session.revoke');});
        send(res,200,{ok:true});return true;
      }
      if(method==='POST'&&action==='reset-password'){
        const data=await body(req,8192);
        confirmPassword(data);
        const current=find(tenant,id);
        if(timingSafeEqual(Buffer.from(hashed(data.password,current.salt),'hex'),Buffer.from(current.password,'hex')))fail(400,'新密码须与当前密码不同');
        updatePassword(current,data.password,'password.reset',actor.id);
        send(res,200,{ok:true});return true;
      }
      if(method==='PUT'&&(!action||['permissions','status','profile'].includes(action))){
        const data=await body(req,32768);
        transaction(()=>{
          const current=find(tenant,id);
          if(action&&data.permissionVersion!==current.permission_version)fail(409,'员工账号已更新，请刷新后重试');
          if(action==='status'){
            if(!['active','disabled'].includes(data.status))fail(400,'员工状态无效');
            run('UPDATE users SET status=? WHERE tenant=? AND id=?',data.status,tenant,id);
            revoke(current);
          }else if(action==='profile'){
            const info=profile(data);
            run('UPDATE users SET display_name=?,phone=?,department=?,position=? WHERE tenant=? AND id=?',info.displayName,info.phone,info.department,info.position,tenant,id);
          }else{
            const beforeCustomerIds=JSON.parse(current.customers);
            const grants=permissionData(actor,data,{customerIds:beforeCustomerIds,modulePermissions:modulesFor(current),actionPermissions:actionsFor(current)});
            run('UPDATE users SET customers=?,module_permissions=?,action_permissions=? WHERE tenant=? AND id=?',
              JSON.stringify(grants.customers),JSON.stringify(grants.modules),JSON.stringify(grants.operations),tenant,id);
            const afterCustomerIds=grants.customers;
            history(tenant,id,actor.id,'user.permissions',{beforeCustomerIds,afterCustomerIds,
              granted:afterCustomerIds.filter(item=>!beforeCustomerIds.includes(item)),
              revoked:beforeCustomerIds.filter(item=>!afterCustomerIds.includes(item)),
              permissionVersion:current.permission_version+1,reason:typeof data.reason==='string'?data.reason.slice(0,500):''});
          }
          run('UPDATE users SET updated_at=?,permission_version=permission_version+1 WHERE tenant=? AND id=?',now(),tenant,id);
          if(action==='status'||action==='profile')history(tenant,id,actor.id,'user.'+action);
          audit(actor,'user.'+(action||'permissions'),id);
        });
        send(res,200,publicUser(find(tenant,id),true));return true;
      }
    }
    if(kind==='legacy-accounts'){
      if(!id&&method==='GET'){
        send(res,200,all('SELECT legacy_id,snapshot,shared_user FROM account_legacy_review WHERE tenant=? ORDER BY legacy_id',tenant)
          .map(row=>({legacyId:row.legacy_id,info:JSON.parse(row.snapshot),sharedUser:row.shared_user})));return true;
      }
      if(!id&&method==='POST'){
        const data=await body(req,256*1024);
        if(!Array.isArray(data.records)||data.records.length>100)fail(400,'每批最多 100 条旧账号');
        let staged=0;
        transaction(()=>{
          for(const row of data.records){
            const legacyId=field(row,'legacyId',128,true),info={
              ...profile(row),originalStatus:field(row,'originalStatus',50),originalRole:field(row,'originalRole',50),
              appliedAt:field(row,'appliedAt',80),reviewedBy:field(row,'reviewedBy',100),reviewedAt:field(row,'reviewedAt',80),
              reviewNote:field(row,'reviewNote',1000),
            };
            staged+=Number(run('INSERT OR IGNORE INTO account_legacy_review VALUES(?,?,?,NULL)',tenant,legacyId,JSON.stringify(info)).changes);
          }
          audit(actor,'legacy-accounts.stage',String(staged));
        });
        send(res,200,{staged});return true;
      }
      if(id&&action==='migrate'&&method==='POST'){
        const data=await body(req,8192);
        confirmPassword(data);
        const user=transaction(()=>{
          const staged=get('SELECT snapshot,shared_user FROM account_legacy_review WHERE tenant=? AND legacy_id=?',tenant,id);
          if(!staged||staged.shared_user)fail(409,'该旧账号未找到或已迁移');
          const info=JSON.parse(staged.snapshot);
          const details={...info,applicationReason:'旧账号待核对',requestedCustomers:'',legacyId:id};
          const account=addUser(tenant,data,{source:'legacy',status:'pending_approval',actor:actor.id,details});
          run('UPDATE account_legacy_review SET shared_user=? WHERE tenant=? AND legacy_id=?',account.id,tenant,id);
          history(tenant,account.id,actor.id,'legacy.migrate',{legacyId:id});
          return account;
        });
        send(res,201,publicUser(user,true));return true;
      }
    }
    return false;
  }
  function accountHistory(user){
    return all('SELECT event,actor,at,data FROM account_history WHERE tenant=? AND subject=? ORDER BY id DESC LIMIT 200',user.tenant,user.id)
      .map(row=>({...row,data:JSON.parse(row.data)}));
  }
  return {bootstrap,sessionFor,reauthenticate,publicRoute,privateRoute};
}
