const {contextBridge, ipcRenderer} = require('electron');

async function invoke(channel,...args) {
  const result=await ipcRenderer.invoke(channel,...args);
  if(!result?.ok)throw new Error(result?.error||'The request could not be completed.');
  return result.data;
}
function subscribe(channel,callback) {
  const listener=(_event,payload)=>callback(payload);
  ipcRenderer.on(channel,listener);
  return ()=>ipcRenderer.removeListener(channel,listener);
}

contextBridge.exposeInMainWorld('restaurantApp',Object.freeze({
  setupStatus:()=>invoke('setup:status'),
  setupOwner:input=>invoke('setup:create-owner',input),
  login:input=>invoke('auth:login',input),
  logout:token=>invoke('auth:logout',token),
  bootstrap:token=>invoke('app:bootstrap',token),
  refresh:token=>invoke('app:refresh',token),
  menuList:(token,query)=>invoke('menu:list',token,query),
  menuManageList:(token,query)=>invoke('menu:manage-list',token,query),
  menuSave:(token,item)=>invoke('menu:save',token,item),
  menuArchive:(token,id)=>invoke('menu:archive',token,id),
  ordersList:(token,query)=>invoke('orders:list',token,query),
  orderGet:(token,id)=>invoke('orders:get',token,id),
  orderCreate:(token,input)=>invoke('orders:create',token,input),
  orderStatus:(token,id,status)=>invoke('orders:status',token,id,status),
  orderPayment:(token,id,input)=>invoke('orders:payment',token,id,input),
  orderRefund:(token,id,input)=>invoke('orders:refund',token,id,input),
  orderCancel:(token,id,reason)=>invoke('orders:cancel',token,id,reason),
  receiptSave:(token,id)=>invoke('receipt:save',token,id),
  emailReceipt:(token,id)=>invoke('email:send',token,id),
  customersList:(token,search)=>invoke('customers:list',token,search),
  customerSave:(token,input)=>invoke('customers:save',token,input),
  customerArchive:(token,id)=>invoke('customers:archive',token,id),
  customerHistory:(token,id)=>invoke('customers:history',token,id),
  stockList:(token,search)=>invoke('stock:list',token,search),
  stockSave:(token,input)=>invoke('stock:save',token,input),
  stockAdjust:(token,id,input)=>invoke('stock:adjust',token,id,input),
  stockDelete:(token,id)=>invoke('stock:delete',token,id),
  stockHistory:(token)=>invoke('stock:history',token),
  reportGet:(token,range)=>invoke('reports:get',token,range),
  reportExport:(token,range)=>invoke('reports:export',token,range),
  settingsGet:token=>invoke('settings:get',token),
  settingsSave:(token,input)=>invoke('settings:save',token,input),
  emailTest:token=>invoke('settings:mail-test',token),
  staffList:token=>invoke('staff:list',token),
  staffCreate:(token,input)=>invoke('staff:create',token,input),
  staffSetActive:(token,id,active)=>invoke('staff:active',token,id,active),
  rolePermissions:token=>invoke('staff:permissions',token),
  saveRolePermissions:(token,changes)=>invoke('staff:permissions-save',token,changes),
  auditList:token=>invoke('audit:list',token),
  emailLog:token=>invoke('email:list',token),
  backupList:token=>invoke('backup:list',token),
  backupCreate:token=>invoke('backup:create',token),
  backupExport:token=>invoke('backup:export',token),
  restoreChoose:token=>invoke('backup:choose-restore',token),
  updateCheck:token=>invoke('updates:check',token),
  updateDownload:token=>invoke('updates:download',token),
  updateInstall:token=>invoke('updates:install',token),
  onUpdate:callback=>subscribe('updates:status',callback),
  onSessionExpired:callback=>subscribe('auth:session-expired',callback)
}));
