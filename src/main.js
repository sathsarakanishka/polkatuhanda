const earlyFs=require('node:fs');
const earlyPath=require('node:path');
process.on('uncaughtExceptionMonitor',error=>{
  try{
    const root=process.env.POLKATUHANDA_DATA_DIR||earlyPath.join(process.env.APPDATA||process.cwd(),'Polkatu Handa Manager');
    const directory=earlyPath.join(root,'logs');earlyFs.mkdirSync(directory,{recursive:true});
    earlyFs.appendFileSync(earlyPath.join(directory,'app.log'),`${new Date().toISOString()} · Uncaught startup exception\n${error?.stack||error}\n\n`,'utf8');
  }catch{}
});
const {app, BrowserWindow, ipcMain, dialog, shell, safeStorage} = require('electron');
const {autoUpdater} = require('electron-updater');
const nodemailer = require('nodemailer');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {DatabaseSync} = require('node:sqlite');
const {RestaurantDatabase, SCHEMA_VERSION, localDate, isFullAccessRole} = require('./database');

app.setName('Polkatu Handa Manager');
if(process.env.POLKATUHANDA_DATA_DIR){
  app.setPath('userData',path.resolve(process.env.POLKATUHANDA_DATA_DIR));
}
app.commandLine.appendSwitch('disable-features','AutofillServerCommunication');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');

const DB_FILE = path.join(app.getPath('userData'),'data','polkatu-handa.sqlite');
const BACKUP_DIR = path.join(app.getPath('userData'),'backups');
const sessions = new Map();
const windows = new Set();
let store;
let mainWindow;
let updateDownloaded = false;
let autoUpdaterReady = false;

function writeLocalError(context,error){
  try{
    const directory=path.join(app.getPath('userData'),'logs');fs.mkdirSync(directory,{recursive:true});
    const detail=error?.stack||error?.message||String(error);
    fs.appendFileSync(path.join(directory,'app.log'),`${new Date().toISOString()} · ${context}\n${detail}\n\n`,{encoding:'utf8'});
  }catch{}
}
process.on('uncaughtException',error=>{writeLocalError('Uncaught main-process error',error);});
process.on('unhandledRejection',error=>{writeLocalError('Unhandled main-process rejection',error);});

function sendToApp(channel, payload) {
  for (const win of windows) if (!win.isDestroyed()) win.webContents.send(channel,payload);
}
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 940, minWidth: 1060, minHeight: 700,
    backgroundColor:'#f6f5ef', show:false,
    title:'Polkatu Handa Manager',
    webPreferences:{
      preload:path.join(__dirname,'preload.js'),
      contextIsolation:true,nodeIntegration:false,sandbox:true,
      webSecurity:true,allowRunningInsecureContent:false
    }
  });
  windows.add(mainWindow);
  mainWindow.once('ready-to-show',()=>mainWindow.show());
  mainWindow.on('closed',()=>windows.delete(mainWindow));
  mainWindow.webContents.setWindowOpenHandler(({url})=>{
    if (/^https:\/\/(?:www\.)?facebook\.com\//i.test(url) || /^https:\/\/wa\.me\//i.test(url)) shell.openExternal(url);
    return {action:'deny'};
  });
  const indexPath=path.join(__dirname,'renderer','index.html');
  const indexUrl=pathToFileURL(indexPath).href;
  mainWindow.webContents.on('will-navigate',(event,url)=>{
    if (url !== indexUrl) event.preventDefault();
  });
  mainWindow.loadFile(indexPath);
}

function currentSession(token) {
  if (typeof token !== 'string' || !sessions.has(token)) throw new Error('Your session has ended. Please sign in again.');
  const id = sessions.get(token);
  const user = store.currentUser(id);
  return {token,id,role:user.role,user};
}
function requirePermission(session, permission) {
  if (!store.hasPermission(session.role,permission)) throw new Error('Your staff role does not have permission to do this.');
}
function register(channel, permission, handler) {
  ipcMain.handle(channel,async (_event,token,...args)=>{
    try {
      const session=currentSession(token);
      if (permission) requirePermission(session,permission);
      return {ok:true,data:await handler(session,...args)};
    } catch (error) { return {ok:false,error:error?.message||'Something went wrong.'}; }
  });
}
function registerPublic(channel,handler) {
  ipcMain.handle(channel,async (_event,...args)=>{
    try {return {ok:true,data:await handler(...args)};}
    catch(error){return {ok:false,error:error?.message||'Something went wrong.'};}
  });
}
function assertAdmin(session) { if (!isFullAccessRole(session.role)) throw new Error('This action requires a full-access account.'); }
function addSession(user) {
  const token=crypto.randomBytes(32).toString('hex');
  sessions.set(token,user.id);
  return {token,user};
}
function makeTransport(settings) {
  if (!settings.smtp_host || !settings.smtp_user || !settings.smtp_from || !settings.smtp_port) throw new Error('Set the SMTP host, port, username and sender email in Business settings first.');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is not available on this device, so saved email credentials cannot be used.');
  const encrypted=store.getSecret('smtp_password');
  let password='';
  if (encrypted) {
    try {password=safeStorage.decryptString(Buffer.from(encrypted,'base64'));}
    catch {throw new Error('The saved email password could not be unlocked. Save it again in Business settings.');}
  }
  if (!password) throw new Error('Add the SMTP password in Business settings first.');
  return nodemailer.createTransport({
    host:settings.smtp_host,port:Number(settings.smtp_port),secure:settings.smtp_secure==='true',
    auth:{user:settings.smtp_user,pass:password},connectionTimeout:12000,greetingTimeout:12000,socketTimeout:20000
  });
}
function escapeHtml(value) {
  return String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'",'&#39;');
}
function receiptHtml(order,settings) {
  const money=n=>`LKR ${Number(n||0).toLocaleString('en-LK')}`;
  const rows=order.items.map(item=>`<tr><td>${escapeHtml(item.name)}<small>${item.quantity} × ${money(item.unitPrice)}</small></td><td>${money(item.lineTotal)}</td></tr>`).join('');
  const type={dine_in:'Dine in',takeaway:'Takeaway',delivery:'Delivery'}[order.orderType]||order.orderType;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font-family:Arial,sans-serif;color:#263327;padding:32px;max-width:720px;margin:auto;font-size:14px}h1{font-family:Georgia,serif;color:#1e3827;font-size:27px;margin:0}p{margin:6px 0;color:#647064}.head{border-bottom:2px solid #b7a267;padding-bottom:18px;margin-bottom:18px}.meta{display:flex;justify-content:space-between;margin:5px 0}table{width:100%;border-collapse:collapse;margin-top:22px}td{padding:10px 0;border-bottom:1px solid #e7e3d7}td:last-child{text-align:right;white-space:nowrap}small{display:block;color:#7c817a;margin-top:4px}.totals{width:260px;margin:10px 0 0 auto}.totals .meta{padding:5px 0}.grand{border-top:1px solid #aaa;padding-top:9px;font-weight:bold;font-size:17px}.thanks{text-align:center;margin-top:38px;border-top:1px dashed #bbb;padding-top:18px}
    </style></head><body><div class="head"><h1>${escapeHtml(settings.business_name)}</h1><p>${escapeHtml(settings.location)} · ${escapeHtml(settings.phone)}</p><p>${escapeHtml(settings.delivery_area)}</p></div>
    <div class="meta"><span><b>Order ${escapeHtml(order.orderNo)}</b></span><span>${escapeHtml(order.createdAt)}</span></div>
    <div class="meta"><span>${escapeHtml(type)}</span><span>${escapeHtml(order.customerName||'Guest')} · ${escapeHtml(order.customerPhone||'')}</span></div>
    ${order.orderType==='delivery'?`<p>${escapeHtml(order.address)}</p>`:''}
    <table><tbody>${rows}</tbody></table><div class="totals">
    <div class="meta"><span>Food</span><span>${money(order.subtotal)}</span></div>${order.discount?`<div class="meta"><span>Discount</span><span>− ${money(order.discount)}</span></div>`:''}
    ${order.deliveryFee?`<div class="meta"><span>Delivery</span><span>${money(order.deliveryFee)}</span></div>`:''}${order.taxAmount?`<div class="meta"><span>Tax</span><span>${money(order.taxAmount)}</span></div>`:''}
    <div class="meta grand"><span>Total</span><span>${money(order.total)}</span></div><div class="meta"><span>Paid</span><span>${money(order.paid)}</span></div><div class="meta"><span>Balance</span><span>${money(order.balance)}</span></div></div>
    ${order.notes?`<p>Note: ${escapeHtml(order.notes)}</p>`:''}<div class="thanks">${escapeHtml(settings.receipt_footer||'Thank you!')}</div></body></html>`;
}
async function makeReceiptPdf(orderId) {
  const order=store.getOrder(orderId), settings=store.settings();
  const win=new BrowserWindow({show:false,width:800,height:1000,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(receiptHtml(order,settings))}`);
    return {order,settings,pdf:await win.webContents.printToPDF({pageSize:'A4',printBackground:true,landscape:false,margins:{top:0.5,bottom:0.5,left:0.6,right:0.6}})};
  } finally {win.destroy();}
}
function installIpc() {
  registerPublic('setup:status',()=>({required:store.userCount()===0,settings:store.settings()}));
  registerPublic('setup:create-owner',input=>addSession(store.setupOwner(input)));
  registerPublic('auth:login',input=>addSession(store.login(input)));
  register('auth:logout',null,session=>{sessions.delete(session.token);return true;});
  register('app:bootstrap','dashboard',session=>({user:session.user,settings:store.settings(),dashboard:store.dashboard()}));
  register('app:refresh','dashboard',session=>({dashboard:store.dashboard(),user:store.currentUser(session.id)}));

  register('menu:list','orders.create',(_s,query={})=>store.menuList({includeUnavailable:!!query.includeUnavailable,search:query.search||''}));
  register('menu:manage-list','menu.manage',(_s,query={})=>store.menuList({includeUnavailable:true,search:query.search||''}));
  register('menu:save','menu.manage',(s,item)=>store.saveMenu(s.id,item));
  register('menu:archive','menu.manage',(s,id)=>store.archiveMenu(s.id,id));

  register('orders:list','orders.view',(_s,query={})=>store.listOrders(query||{}));
  register('orders:get','orders.view',(_s,id)=>store.getOrder(id));
  register('orders:create','orders.create',(s,input)=>store.createOrder(s.id,input));
  register('orders:status',null,(s,id,status)=>{
    requirePermission(s,s.role==='kitchen'?'orders.update_status':'orders.update');
    return store.changeOrderStatus(s.id,s.role,id,status);
  });
  register('orders:payment','orders.update',(s,id,input)=>store.addPayment(s.id,id,input));
  register('orders:refund','orders.update',(s,id,input)=>{if(!isFullAccessRole(s.role))throw new Error('A full-access account is required to issue a refund.');return store.addPayment(s.id,id,{...input,kind:'refund'});});
  register('orders:cancel','orders.update',(s,id,reason)=>{if(!isFullAccessRole(s.role))throw new Error('A full-access account is required to cancel an order.');return store.cancelOrder(s.id,id,reason);});

  register('customers:list','customers.manage',(_s,search='')=>store.listCustomers(search));
  register('customers:save','customers.manage',(s,input)=>store.saveCustomer(s.id,input));
  register('customers:archive','customers.manage',(s,id)=>store.archiveCustomer(s.id,id));
  register('customers:history','customers.manage',(_s,id)=>store.customerHistory(id));

  register('stock:list','stock.manage',(_s,search='')=>store.stockList(search));
  register('stock:save','stock.manage',(s,input)=>store.saveStockItem(s.id,input));
  register('stock:adjust','stock.manage',(s,id,input)=>store.adjustStock(s.id,id,input));
  register('stock:delete','stock.manage',(s,id)=>store.deleteStockItem(s.id,id));
  register('stock:history','stock.manage',()=>store.stockHistory());

  register('reports:get','reports.view',(_s,range)=>store.reports(range||{}));
  register('reports:export','reports.view',async (_s,range)=>{
    const {filePath,canceled}=await dialog.showSaveDialog(mainWindow,{title:'Export sales report',defaultPath:`Polkatu-sales-${localDate()}.csv`,filters:[{name:'CSV spreadsheet',extensions:['csv']}]});
    if(canceled||!filePath)return {canceled:true};
    store.saveFileCsv(filePath,store.reportCsv(range||{}));return {canceled:false,filePath};
  });
  register('receipt:save','orders.view',async (_s,id)=>{
    const {order,pdf}=await makeReceiptPdf(id);
    const {filePath,canceled}=await dialog.showSaveDialog(mainWindow,{title:'Save order receipt as PDF',defaultPath:`${order.orderNo}-receipt.pdf`,filters:[{name:'PDF',extensions:['pdf']}]});
    if(canceled||!filePath)return {canceled:true};
    fs.writeFileSync(filePath,pdf);return {canceled:false,filePath};
  });

  register('settings:get','dashboard',()=>store.settings());
  register('settings:save',null,(s,input)=>{assertAdmin(s);let encryptedPassword=null;if(input.smtp_password){
    if(!safeStorage.isEncryptionAvailable())throw new Error('Windows secure storage is not available, so the SMTP password cannot be saved.');
    encryptedPassword=safeStorage.encryptString(String(input.smtp_password)).toString('base64');
  }
    const result=store.saveSettings(s.id,input);if(encryptedPassword)store.saveEncryptedSetting(s.id,'smtp_password',encryptedPassword);return result;});
  register('settings:mail-test',null,async s=>{assertAdmin(s);const transport=makeTransport(store.settings());try{await transport.verify();return 'Email connection verified.';}finally{transport.close();}});
  register('staff:list',null,s=>{assertAdmin(s);return store.staffList();});
  register('staff:create',null,(s,input)=>{assertAdmin(s);return store.createStaff(s.id,input);});
  register('staff:active',null,(s,id,active)=>{assertAdmin(s);return store.setStaffActive(s.id,id,!!active);});
  register('staff:permissions',null,s=>{assertAdmin(s);return store.permissionSettings();});
  register('staff:permissions-save',null,(s,changes)=>{assertAdmin(s);return store.setRolePermissions(s.id,changes);});
  register('audit:list',null,s=>{assertAdmin(s);return store.auditList();});
  register('email:list',null,s=>{assertAdmin(s);return store.mailLog();});
  register('email:send','orders.view',async (s,id)=>{
    const order=store.getOrder(id);
    if(!order.customerEmail){store.logEmail(s.id,id,'','failed','Customer email is missing.');throw new Error('Add an email address to this customer before sending a receipt.');}
    let transport;
    try {
      const settings=store.settings(); transport=makeTransport(settings);
      const {pdf}=await makeReceiptPdf(id);
      const info=await transport.sendMail({from:settings.smtp_from,to:order.customerEmail,
        subject:`${settings.business_name} receipt · ${order.orderNo}`,
        text:`Thank you for ordering from ${settings.business_name}. Your receipt is attached.`,
        attachments:[{filename:`${order.orderNo}-receipt.pdf`,content:pdf,contentType:'application/pdf'}]});
      if(!info.accepted?.length) throw new Error(info.rejected?.join(', ')||'The email provider did not accept this address.');
      store.logEmail(s.id,id,order.customerEmail,'sent','Accepted by the SMTP provider.');
      return {sent:true,recipient:order.customerEmail};
    } catch(error) {store.logEmail(s.id,id,order.customerEmail,'failed',error.message);throw new Error(`Receipt email was not sent: ${error.message}`);}
    finally {transport?.close();}
  });

  register('backup:list',null,s=>{assertAdmin(s);return fs.readdirSync(BACKUP_DIR,{withFileTypes:true})
    .filter(f=>f.isFile()&&/^polkatu-.*\.sqlite$/i.test(f.name)).map(f=>({name:f.name,path:path.join(BACKUP_DIR,f.name),size:fs.statSync(path.join(BACKUP_DIR,f.name)).size,modified:fs.statSync(path.join(BACKUP_DIR,f.name)).mtime.toISOString()})).sort((a,b)=>b.modified.localeCompare(a.modified));});
  register('backup:create',null,async s=>{assertAdmin(s);return createBackup('manual');});
  register('backup:export',null,async s=>{assertAdmin(s);const {filePath,canceled}=await dialog.showSaveDialog(mainWindow,{title:'Export a portable database backup (unencrypted)',defaultPath:`polkatu-${localDate()}.sqlite`,filters:[{name:'SQLite database',extensions:['sqlite']}]});if(canceled||!filePath)return {canceled:true};const temp=`${filePath}.${crypto.randomUUID()}.tmp`;try{await store.backup(temp);fs.copyFileSync(temp,filePath);}finally{try{fs.unlinkSync(temp);}catch{}}return {canceled:false,filePath,unencrypted:true};});
  register('backup:restore','dashboard',async (s,source)=>{assertAdmin(s);return restoreBackup(source);});
  register('backup:choose-restore',null,async s=>{assertAdmin(s);const {canceled,filePaths}=await dialog.showOpenDialog(mainWindow,{title:'Choose a Polkatu Handa backup',properties:['openFile'],filters:[{name:'SQLite backup',extensions:['sqlite']}]});if(canceled||!filePaths?.length)return {canceled:true};const result=await restoreBackup(filePaths[0]);return {...result,canceled:false};});

  register('updates:check',null,async s=>{assertAdmin(s);return checkForUpdates();});
  register('updates:download',null,async s=>{assertAdmin(s);if(!autoUpdaterReady)throw new Error('Set an HTTPS update feed in Business settings first.');sendToApp('updates:status',{state:'downloading',message:'Downloading update…'});await autoUpdater.downloadUpdate();return {started:true};});
  register('updates:install',null,s=>{assertAdmin(s);if(!updateDownloaded)throw new Error('Download an update before installing it.');autoUpdater.quitAndInstall();return true;});
}

async function createBackup(kind='scheduled') {
  fs.mkdirSync(BACKUP_DIR,{recursive:true});
  const day=localDate();
  if(kind==='scheduled'&&store.settings().last_auto_backup===day)return {created:false,reason:'already-created-today'};
  const target=path.join(BACKUP_DIR,`polkatu-${day}${kind==='pre-restore'?'-pre-restore':''}.sqlite`);
  const unique=target.replace(/\.sqlite$/,`-${Date.now()}.sqlite`);
  const file=fs.existsSync(target)?unique:target;
  await store.backup(file);
  if(kind==='scheduled')store.markAutoBackup(day);
  store.cleanOldBackups(BACKUP_DIR,store.settings().backup_retention||30);
  return {created:true,filePath:file,encrypted:false};
}
async function restoreBackup(source) {
  if(typeof source!=='string'||!source)throw new Error('Choose a backup file.');
  const validated=store.prepareRestore(source,BACKUP_DIR);
  await store.backup(validated.backupPath);
  const staging=path.join(path.dirname(DB_FILE),`restore-${crypto.randomUUID()}.sqlite`);
  const original=path.join(path.dirname(DB_FILE),`before-restore-${crypto.randomUUID()}.sqlite`);
  fs.copyFileSync(source,staging);
  store.close();
  try {
    fs.copyFileSync(DB_FILE,original);
    for(const suffix of ['-wal','-shm'])try{fs.unlinkSync(DB_FILE+suffix);}catch{}
    fs.unlinkSync(DB_FILE);
    fs.renameSync(staging,DB_FILE);
    store=new RestaurantDatabase(DB_FILE);
    if(!store.integrityCheck())throw new Error('Restored database integrity check failed.');
  } catch(error) {
    try {store?.close();}catch{}
    try {fs.copyFileSync(original,DB_FILE);store=new RestaurantDatabase(DB_FILE);}catch{}
    try{fs.unlinkSync(staging);}catch{}
    throw new Error(`Restore failed; the previous data file was retained. ${error.message}`);
  } finally {try{fs.unlinkSync(original);}catch{} }
  sessions.clear();
  sendToApp('auth:session-expired',{message:'Backup restored. Please sign in again.'});
  return {restored:true,requiresLogin:true};
}
async function initializeStore() {
  fs.mkdirSync(path.dirname(DB_FILE),{recursive:true});
  fs.mkdirSync(BACKUP_DIR,{recursive:true});
  if(fs.existsSync(DB_FILE)) {
    const probe=new DatabaseSync(DB_FILE,{readOnly:true,enableForeignKeyConstraints:true});
    const version=probe.prepare('PRAGMA user_version').get().user_version; probe.close();
    if(version>=0&&version<SCHEMA_VERSION) {
      const before=new DatabaseSync(DB_FILE,{enableForeignKeyConstraints:true});
      let backupPath=path.join(BACKUP_DIR,`polkatu-${localDate()}-pre-migration.sqlite`);
      if(fs.existsSync(backupPath))backupPath=backupPath.replace(/\.sqlite$/,`-${Date.now()}.sqlite`);
      try {before.exec(`VACUUM main INTO '${backupPath.replaceAll("'","''")}'`);}
      finally {before.close();}
    }
  }
  store=new RestaurantDatabase(DB_FILE);
  await createBackup('scheduled');
  setInterval(()=>createBackup('scheduled').catch(()=>{}),60*60*1000).unref();
}
function initUpdater() {
  autoUpdater.autoDownload=false;
  autoUpdater.autoInstallOnAppQuit=false;
  autoUpdater.on('checking-for-update',()=>sendToApp('updates:status',{state:'checking',message:'Checking for updates…'}));
  autoUpdater.on('update-available',info=>sendToApp('updates:status',{state:'available',version:info.version,message:`Version ${info.version} is ready to download.`}));
  autoUpdater.on('update-not-available',()=>sendToApp('updates:status',{state:'current',message:'You have the latest version.'}));
  autoUpdater.on('download-progress',p=>sendToApp('updates:status',{state:'downloading',percent:Math.round(p.percent),message:`Downloading update · ${Math.round(p.percent)}%`}));
  autoUpdater.on('update-downloaded',info=>{updateDownloaded=true;sendToApp('updates:status',{state:'downloaded',version:info.version,message:`Version ${info.version} is ready to install.`});});
  autoUpdater.on('error',error=>sendToApp('updates:status',{state:'error',message:`Update check failed: ${error.message}`}));
}
async function checkForUpdates() {
  const feed=store.settings().update_feed;
  if(!feed)return {configured:false,message:'Set an HTTPS update feed in Business settings first.'};
  if(!/^https:\/\//i.test(feed)||/https:\/\/[^/]*@/i.test(feed))throw new Error('Update feed must use HTTPS and cannot contain credentials.');
  if(!app.isPackaged)return {configured:true,checked:false,message:'Update checks run from the installed application.'};
  autoUpdater.setFeedURL({provider:'generic',url:feed}); autoUpdaterReady=true;
  try {const result=await autoUpdater.checkForUpdates();return {configured:true,checked:true,version:result?.updateInfo?.version||null};}
  catch(error){sendToApp('updates:status',{state:'error',message:`Update check failed: ${error.message}`});throw error;}
}
app.whenReady().then(async()=>{
  try {
    await initializeStore();
    installIpc(); initUpdater(); createMainWindow();
    if(app.isPackaged&&store.settings().update_feed) checkForUpdates().catch(()=>{});
  } catch(error) {
    writeLocalError('Startup failed',error);
    dialog.showErrorBox('Polkatu Handa Manager could not start',error.message);
    app.quit();
  }
});
app.on('window-all-closed',()=>{store?.close();if(process.platform!=='darwin')app.quit();});
app.on('before-quit',()=>{store?.close();});
