// Use the server's local calendar, including local DST rules.
export function scheduledSlot(time,now){
  const [hour,minute]=time.split(':').map(Number);
  const date=new Date(now);
  date.setHours(hour,minute,0,0);
  if(date>now){
    date.setDate(date.getDate()-1);
    date.setHours(hour,minute,0,0);
  }
  const key=[date.getFullYear(),date.getMonth()+1,date.getDate()].map(value=>String(value).padStart(2,'0')).join('-');
  return {key,at:date};
}
export function startBackupScheduler(tick,interval=15000){
  const execute=()=>Promise.resolve().then(tick).catch(error=>console.error('自动备份检查失败',error.message));
  const timer=setInterval(execute,interval);
  timer.unref();
  void execute();
  return ()=>clearInterval(timer);
}
