const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {RestaurantDatabase,roleHasPermission}=require('../src/database');

let directory,store,owner;
test.beforeEach(()=>{
  directory=fs.mkdtempSync(path.join(os.tmpdir(),'polkatu-manager-'));
  store=new RestaurantDatabase(path.join(directory,'data.sqlite'));
  assert.equal(store.userCount(),0,'a new install does not contain a shared account');
  owner=store.setupOwner({username:'restaurant-owner',displayName:'Restaurant Owner',password:'change-this-password'});
});
test.afterEach(()=>{
  try{store?.close();}catch{}
  try{fs.rmSync(directory,{recursive:true,force:true});}catch{}
});

test('role presets restrict owner, cashier, manager and kitchen actions',()=>{
  assert.equal(roleHasPermission('owner','settings.save'),true);
  assert.equal(roleHasPermission('developer','settings.save'),true);
  assert.equal(roleHasPermission('developer','backup.restore'),true);
  assert.equal(roleHasPermission('manager','stock.manage'),true);
  assert.equal(roleHasPermission('cashier','orders.create'),true);
  assert.equal(roleHasPermission('cashier','reports.view'),false);
  assert.equal(roleHasPermission('kitchen','orders.update_status'),true);
  assert.equal(roleHasPermission('kitchen','orders.update'),false);
  assert.equal(roleHasPermission('unknown','orders.view'),false);
});

test('developer is a separate full-access staff role',()=>{
  const developer=store.createStaff(owner.id,{username:'restaurant-dev',displayName:'Restaurant Developer',role:'developer',password:'developer-password'});
  assert.equal(developer.role,'developer');
  assert.equal(store.currentUser(developer.id).permissions.includes('*'),true);
  assert.equal(store.hasPermission('developer','settings.save'),true);
  assert.equal(store.hasPermission('developer','backup.restore'),true);
});

test('owner permission changes are persisted for backend role checks',()=>{
  assert.equal(store.hasPermission('cashier','reports.view'),false);
  store.setRolePermissions(owner.id,[
    {role:'cashier',permission:'reports.view',enabled:true},
    {role:'kitchen',permission:'orders.view',enabled:false}
  ]);
  assert.equal(store.hasPermission('cashier','reports.view'),true);
  assert.equal(store.hasPermission('kitchen','orders.view'),false);
  assert.equal(store.currentUser(owner.id).permissions.includes('*'),true);
});

test('billing keeps sale-time prices and applies payments and refunds accurately',()=>{
  const dish=store.menuList()[0];
  const order=store.createOrder(owner.id,{
    orderType:'takeaway',customerName:'Sample customer',customerPhone:'071 234 5678',
    items:[{menuItemId:dish.id,quantity:2}],discount:100,paidNow:300,paymentMethod:'cash'
  });
  assert.equal(order.subtotal,1200);
  assert.equal(order.total,1100);
  assert.equal(order.paid,300);
  assert.equal(order.balance,800);
  assert.equal(order.items[0].unitPrice,600);

  store.saveMenu(owner.id,{...dish,price:750});
  assert.equal(store.getOrder(order.id).items[0].unitPrice,600);
  assert.throws(()=>store.createOrder(owner.id,{orderType:'takeaway',items:[{menuItemId:dish.id,quantity:1}],discount:751}),/Discount cannot exceed/);
  assert.throws(()=>store.addPayment(owner.id,order.id,{amount:801,method:'cash'}),/outstanding balance/);
  const paid=store.addPayment(owner.id,order.id,{amount:800,method:'bank'});
  assert.equal(paid.paymentStatus,'paid');
  const refunded=store.addPayment(owner.id,order.id,{amount:200,method:'cash',kind:'refund',note:'Adjustment'});
  assert.equal(refunded.paid,900);
  assert.equal(refunded.balance,200);
  assert.equal(refunded.paymentStatus,'partial');
});

test('stock movements preserve counts and reject negative inventory',()=>{
  const item=store.saveStockItem(owner.id,{name:'Rice',unit:'kg',quantity:4,reorderLevel:2});
  assert.equal(item.quantity,4);
  store.adjustStock(owner.id,item.id,{direction:'out',quantity:1.5,reason:'Kitchen use'});
  const after=store.adjustStock(owner.id,item.id,{direction:'in',quantity:2,reason:'New delivery'});
  assert.equal(after.quantity,4.5);
  assert.equal(after.low,false);
  assert.equal(store.stockHistory().length,3);
  assert.throws(()=>store.adjustStock(owner.id,item.id,{direction:'out',quantity:9,reason:'Invalid overuse'}),/below zero/);
  assert.equal(store.stockList()[0].quantity,4.5);
});

test('schema version and owner survive reopening an offline database',()=>{
  const dbFile=store.filePath;
  store.close();
  const legacy=new DatabaseSync(dbFile);
  legacy.exec('PRAGMA user_version = 0');
  legacy.close();
  store=new RestaurantDatabase(dbFile);
  assert.equal(store.db.prepare('PRAGMA user_version').get().user_version,3);
  assert.equal(store.userCount(),1);
  assert.equal(store.menuList().length,1);
  assert.equal(store.integrityCheck(),true);
});

test('version 2 databases migrate the users table without losing accounts',()=>{
  const dbFile=store.filePath;
  store.close();
  const legacy=new DatabaseSync(dbFile);
  legacy.exec(`
    PRAGMA foreign_keys=OFF;
    CREATE TABLE users_v2 (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','manager','cashier','kitchen')),
      salt TEXT NOT NULL, password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    INSERT INTO users_v2 SELECT id,username,display_name,role,salt,password_hash,active,created_at FROM users;
    DROP TABLE users;
    ALTER TABLE users_v2 RENAME TO users;
    PRAGMA user_version=2;
  `);
  legacy.close();
  store=new RestaurantDatabase(dbFile);
  assert.equal(store.db.prepare('PRAGMA user_version').get().user_version,3);
  assert.equal(store.userCount(),1);
  const developer=store.createStaff(owner.id,{username:'migrated-dev',displayName:'Migrated Developer',role:'developer',password:'developer-password'});
  assert.equal(developer.role,'developer');
  assert.equal(store.integrityCheck(),true);
});

test('SQLite backup can be reopened, checked and selected for restore',async()=>{
  const before=path.join(directory,'before.sqlite');
  await store.backup(before);
  assert.equal(fs.statSync(before).size>0,true);
  store.saveMenu(owner.id,{...store.menuList()[0],name:'Changed after backup'});
  const backups=path.join(directory,'backups');fs.mkdirSync(backups);
  const verified=store.prepareRestore(before,backups);
  await store.backup(verified.backupPath);
  const restored=new RestaurantDatabase(before);
  try{
    assert.equal(restored.integrityCheck(),true);
    assert.equal(restored.menuList()[0].name,'Daily Rice & Curry');
    assert.equal(restored.userCount(),1);
  }finally{restored.close();}
});

test('update feeds reject insecure URLs and credential-bearing feeds',()=>{
  store.saveSettings(owner.id,{update_feed:'https://updates.example.org/polkatu/windows/'});
  assert.equal(store.settings().update_feed,'https://updates.example.org/polkatu/windows');
  assert.throws(()=>store.saveSettings(owner.id,{update_feed:'http://updates.example.org/feed'}),/HTTPS/);
  assert.throws(()=>store.saveSettings(owner.id,{update_feed:'https://staff:secret@updates.example.org/feed'}),/credentials/);
  assert.throws(()=>store.saveSettings(owner.id,{update_feed:'https://updates.example.org/feed?token=secret'}),/credentials/);
});
