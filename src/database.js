const {DatabaseSync} = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const VERSION = 3;
const ROLE_PERMISSIONS = Object.freeze({
  owner: ['*'],
  developer: ['*'],
  manager: ['dashboard', 'orders.view', 'orders.create', 'orders.update', 'menu.manage', 'customers.manage', 'stock.manage', 'reports.view'],
  cashier: ['dashboard', 'orders.view', 'orders.create', 'orders.update', 'customers.manage'],
  kitchen: ['dashboard', 'orders.view', 'orders.update_status']
});
const PERMISSION_CATALOG = Object.freeze([
  {key:'dashboard',label:'Open the daily overview'},
  {key:'orders.view',label:'View orders and receipts'},
  {key:'orders.create',label:'Create customer orders'},
  {key:'orders.update',label:'Update orders and record payments'},
  {key:'orders.update_status',label:'Move orders through kitchen status'},
  {key:'menu.manage',label:'Edit the menu and prices'},
  {key:'customers.manage',label:'Manage customer records'},
  {key:'stock.manage',label:'Manage stock counts'},
  {key:'reports.view',label:'View and export sales reports'}
]);
function isFullAccessRole(role) { return role === 'owner' || role === 'developer'; }
function roleHasPermission(role,permission) {
  const permissions=ROLE_PERMISSIONS[role]||[];
  return permissions.includes('*')||permissions.includes(permission);
}
const DEFAULT_SETTINGS = Object.freeze({
  business_name: 'Polkatu Handa Restaurant',
  country: 'Sri Lanka', currency: 'LKR', timezone: 'Asia/Colombo',
  phone: '072 330 3175', location: 'Anuradhapura', delivery_area: 'Anuradhapura town area',
  delivery_fee: '0', tax_percent: '0', receipt_footer: 'Thank you for supporting a local restaurant!',
  smtp_host: '', smtp_port: '587', smtp_user: '', smtp_from: '', smtp_secure: 'false', smtp_password: '',
  update_feed: '', backup_retention: '30',
  last_auto_backup: ''
});

function localTimestamp() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date());
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
function localDate() { return localTimestamp().slice(0, 10); }
function cleanText(value, field, max = 160, {required = false} = {}) {
  if (typeof value !== 'string') value = value == null ? '' : String(value);
  const result = value.trim();
  if (required && !result) throw new Error(`${field} is required.`);
  if (result.length > max) throw new Error(`${field} must be ${max} characters or fewer.`);
  return result;
}
function money(value, field) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > 100000000) throw new Error(`${field} must be a whole LKR amount.`);
  return n;
}
function newId() { return crypto.randomUUID(); }
function csvCell(value) {
  const text = String(value ?? '');
  return `"${text.replaceAll('"', '""')}"`;
}

class RestaurantDatabase {
  constructor(filePath) {
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), {recursive: true});
    this.db = new DatabaseSync(filePath,{enableForeignKeyConstraints:true});
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.closed=false;
    this.migrate();
  }

  transaction(callback) {
    this.db.exec('BEGIN IMMEDIATE');
    try {const result=callback();this.db.exec('COMMIT');return result;}
    catch(error){try{this.db.exec('ROLLBACK');}catch{}throw error;}
  }

  migrate() {
    const before = this.db.prepare('PRAGMA user_version').get().user_version;
    if (before > VERSION) throw new Error('This data file was created by a newer version of Polkatu Handa Manager. Update the app before opening it.');
    const userSchema=this.db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql||'';
    const rebuildUsers=!!userSchema&&!userSchema.includes("'developer'");
    if(rebuildUsers)this.db.exec('PRAGMA foreign_keys = OFF');
    const tx = () => this.transaction(() => {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS role_permissions (
          role TEXT NOT NULL CHECK(role IN ('manager','cashier','kitchen')),
          permission TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL,
          PRIMARY KEY(role,permission)
        );
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
          display_name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','developer','manager','cashier','kitchen')),
          salt TEXT NOT NULL, password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS customers (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
          archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS customers_phone_idx ON customers(phone);
        CREATE TABLE IF NOT EXISTS menu_items (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Meals',
          description TEXT NOT NULL DEFAULT '', price INTEGER NOT NULL CHECK(price >= 0),
          available INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS orders (
          id TEXT PRIMARY KEY, order_no TEXT NOT NULL UNIQUE, customer_id TEXT,
          customer_name TEXT NOT NULL DEFAULT '', customer_phone TEXT NOT NULL DEFAULT '',
          customer_email TEXT NOT NULL DEFAULT '', order_type TEXT NOT NULL CHECK(order_type IN ('dine_in','takeaway','delivery')),
          delivery_area TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','preparing','ready','out_for_delivery','completed','cancelled')),
          subtotal INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0, delivery_fee INTEGER NOT NULL DEFAULT 0,
          tax_amount INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
          notes TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
          cancelled_reason TEXT NOT NULL DEFAULT '',
          FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE SET NULL,
          FOREIGN KEY(created_by) REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS orders_created_idx ON orders(created_at);
        CREATE INDEX IF NOT EXISTS orders_status_idx ON orders(status);
        CREATE TABLE IF NOT EXISTS order_items (
          id TEXT PRIMARY KEY, order_id TEXT NOT NULL, menu_item_id TEXT,
          item_name TEXT NOT NULL, unit_price INTEGER NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0),
          line_total INTEGER NOT NULL,
          FOREIGN KEY(order_id) REFERENCES orders(id) ON DELETE CASCADE,
          FOREIGN KEY(menu_item_id) REFERENCES menu_items(id) ON DELETE SET NULL
        );
        CREATE TABLE IF NOT EXISTS payments (
          id TEXT PRIMARY KEY, order_id TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0),
          method TEXT NOT NULL CHECK(method IN ('cash','card','bank','online')),
          kind TEXT NOT NULL CHECK(kind IN ('payment','refund')), note TEXT NOT NULL DEFAULT '',
          created_by TEXT NOT NULL, created_at TEXT NOT NULL,
          FOREIGN KEY(order_id) REFERENCES orders(id) ON DELETE CASCADE,
          FOREIGN KEY(created_by) REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS stock_items (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, unit TEXT NOT NULL DEFAULT 'units',
          quantity REAL NOT NULL DEFAULT 0 CHECK(quantity >= 0), reorder_level REAL NOT NULL DEFAULT 0 CHECK(reorder_level >= 0),
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS stock_movements (
          id TEXT PRIMARY KEY, stock_item_id TEXT, item_name TEXT NOT NULL,
          direction TEXT NOT NULL CHECK(direction IN ('in','out','set')),
          quantity REAL NOT NULL, previous_quantity REAL NOT NULL, new_quantity REAL NOT NULL,
          reason TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
          FOREIGN KEY(stock_item_id) REFERENCES stock_items(id) ON DELETE SET NULL,
          FOREIGN KEY(created_by) REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS email_log (
          id TEXT PRIMARY KEY, order_id TEXT NOT NULL, recipient TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('sent','failed')), message TEXT NOT NULL,
          created_by TEXT NOT NULL, created_at TEXT NOT NULL,
          FOREIGN KEY(order_id) REFERENCES orders(id) ON DELETE CASCADE,
          FOREIGN KEY(created_by) REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS audit_log (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL, action TEXT NOT NULL,
          entity TEXT NOT NULL, entity_id TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL, FOREIGN KEY(user_id) REFERENCES users(id)
        );
      `);
      if(rebuildUsers){
        this.db.exec(`
          CREATE TABLE users_v3 (
            id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
            display_name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','developer','manager','cashier','kitchen')),
            salt TEXT NOT NULL, password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
          );
          INSERT INTO users_v3(id,username,display_name,role,salt,password_hash,active,created_at)
            SELECT id,username,display_name,role,salt,password_hash,active,created_at FROM users;
          DROP TABLE users;
          ALTER TABLE users_v3 RENAME TO users;
        `);
      }
      const insertSetting = this.db.prepare('INSERT OR IGNORE INTO app_settings(key, value) VALUES(?, ?)');
      for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) insertSetting.run(key, value);
      const grant=this.db.prepare('INSERT OR IGNORE INTO role_permissions(role,permission,updated_by,updated_at) VALUES(?,?,\'system\',?)');
      const rolePermissions={manager:ROLE_PERMISSIONS.manager,cashier:ROLE_PERMISSIONS.cashier,kitchen:ROLE_PERMISSIONS.kitchen};
      for(const [role,permissions] of Object.entries(rolePermissions))for(const permission of permissions)grant.run(role,permission,localTimestamp());
      if (before === 0 && this.db.prepare('SELECT COUNT(*) AS n FROM menu_items').get().n === 0) {
        const ts = localTimestamp();
        this.db.prepare('INSERT INTO menu_items(id,name,category,description,price,available,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)')
          .run(newId(), 'Daily Rice & Curry', 'Meals', 'Rice and curry meal advertised by the restaurant.', 600, ts, ts);
      }
      this.db.exec(`PRAGMA user_version = ${VERSION}`);
    });
    try { tx(); }
    finally { if(rebuildUsers)this.db.exec('PRAGMA foreign_keys = ON'); }
  }

  audit(userId, action, entity, entityId = '', details = '') {
    this.db.prepare('INSERT INTO audit_log(id,user_id,action,entity,entity_id,details,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(newId(), userId, action, entity, entityId, String(details).slice(0, 500), localTimestamp());
  }
  settings() {
    const data = Object.fromEntries(this.db.prepare('SELECT key,value FROM app_settings').all().map(x => [x.key, x.value]));
    delete data.smtp_password;
    return data;
  }
  hasOwner() { return this.db.prepare("SELECT 1 FROM users WHERE role='owner' AND active=1 LIMIT 1").get() != null; }
  userCount() { return this.db.prepare('SELECT COUNT(*) AS n FROM users').get().n; }

  setupOwner(input) {
    if (this.userCount() > 0) throw new Error('Initial setup is already complete. Sign in to continue.');
    const username = cleanText(input.username, 'Username', 32, {required: true});
    const name = cleanText(input.displayName, 'Name', 80, {required: true});
    const password = String(input.password || '');
    if (username.length < 3 || !/^[\p{L}\p{N}._-]+$/u.test(username)) throw new Error('Use at least 3 letters or numbers for the username.');
    if (password.length < 10 || password.length > 200) throw new Error('Choose a password that is at least 10 characters long.');
    const id = newId(), salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    this.db.prepare('INSERT INTO users(id,username,display_name,role,salt,password_hash,created_at) VALUES(?,?,?,\'owner\',?,?,?)')
      .run(id, username, name, salt, hash, localTimestamp());
    this.audit(id, 'setup_owner', 'user', id, 'First owner account created.');
    return this.safeUser(this.db.prepare('SELECT * FROM users WHERE id=?').get(id));
  }
  safeUser(user) {
    return {id: user.id, username: user.username, displayName: user.display_name, role: user.role,
      permissions: isFullAccessRole(user.role)?['*']:this.permissionsForRole(user.role)};
  }
  permissionsForRole(role) {
    if(isFullAccessRole(role))return ['*'];
    return this.db.prepare('SELECT permission FROM role_permissions WHERE role=? ORDER BY permission').all(role).map(x=>x.permission);
  }
  permissionSettings() {
    const roles=['manager','cashier','kitchen'];
    const grants=Object.fromEntries(roles.map(role=>[role,this.permissionsForRole(role)]));
    return {roles,permissions:PERMISSION_CATALOG,grants};
  }
  setRolePermissions(actorId,changes) {
    if(!Array.isArray(changes)||changes.length>PERMISSION_CATALOG.length*3)throw new Error('Permission updates are not valid.');
    const allowedRoles=new Set(['manager','cashier','kitchen']),allowedPermissions=new Set(PERMISSION_CATALOG.map(x=>x.key));
    const upsert=this.db.prepare('INSERT INTO role_permissions(role,permission,updated_by,updated_at) VALUES(?,?,?,?) ON CONFLICT(role,permission) DO UPDATE SET updated_by=excluded.updated_by,updated_at=excluded.updated_at');
    const remove=this.db.prepare('DELETE FROM role_permissions WHERE role=? AND permission=?');
    this.transaction(()=>{
      for(const change of changes){
        if(!allowedRoles.has(change.role)||!allowedPermissions.has(change.permission))throw new Error('Permission update contains an unsupported role or action.');
        if(change.enabled)upsert.run(change.role,change.permission,actorId,localTimestamp());
        else remove.run(change.role,change.permission);
      }
      this.audit(actorId,'permission_change','staff_roles','',`Updated ${changes.length} role permissions.`);
    });
    return this.permissionSettings();
  }
  hasPermission(role,permission) { return isFullAccessRole(role)||this.db.prepare('SELECT 1 FROM role_permissions WHERE role=? AND permission=?').get(role,permission)!=null; }
  login(input) {
    const username = cleanText(input.username, 'Username', 32, {required: true});
    const user = this.db.prepare('SELECT * FROM users WHERE username=? COLLATE NOCASE AND active=1').get(username);
    const password = String(input.password || '');
    if (!user || password.length > 200 || !crypto.timingSafeEqual(
      crypto.scryptSync(password, user.salt, 64), Buffer.from(user.password_hash, 'hex'))
    ) throw new Error('Username or password is incorrect.');
    return this.safeUser(user);
  }
  currentUser(id) {
    const user = this.db.prepare('SELECT * FROM users WHERE id=? AND active=1').get(id);
    if (!user) throw new Error('This staff account is no longer active. Sign in with an active account.');
    return this.safeUser(user);
  }

  dashboard() {
    const date = localDate();
    const ordersToday = this.db.prepare("SELECT COUNT(*) AS count FROM orders WHERE substr(created_at,1,10)=? AND status!='cancelled'").get(date).count;
    const revenue = this.db.prepare(`SELECT COALESCE(SUM(COALESCE((SELECT SUM(CASE WHEN kind='payment' THEN amount ELSE -amount END)
      FROM payments p WHERE p.order_id=o.id),0)),0) AS total FROM orders o
      WHERE substr(o.created_at,1,10)=? AND o.status!='cancelled'`).get(date).total;
    const unpaid = this.db.prepare(`SELECT COUNT(*) AS count FROM orders o WHERE o.status!='cancelled' AND o.total >
      COALESCE((SELECT SUM(CASE WHEN kind='payment' THEN amount ELSE -amount END) FROM payments p WHERE p.order_id=o.id),0)`).get().count;
    const active = this.db.prepare("SELECT COUNT(*) AS count FROM orders WHERE substr(created_at,1,10)=? AND status IN ('received','preparing','ready','out_for_delivery')").get(date).count;
    const latest = this.listOrders({limit: 8});
    const lowStock = this.db.prepare('SELECT COUNT(*) AS count FROM stock_items WHERE quantity<=reorder_level').get().count;
    return {date, ordersToday, revenue, unpaid, active, lowStock, latest};
  }

  menuList({includeUnavailable = false, search = ''} = {}) {
    const q = `%${cleanText(search, 'Search', 100)}%`;
    return this.db.prepare(`SELECT * FROM menu_items WHERE (?=1 OR available=1) AND (name LIKE ? OR category LIKE ?)
      ORDER BY category,name`).all(includeUnavailable ? 1 : 0, q, q).map(x => ({
      id: x.id, name: x.name, category: x.category, description: x.description, price: x.price,
      available: !!x.available, updatedAt: x.updated_at
    }));
  }
  saveMenu(userId, item) {
    const id = item.id ? cleanText(item.id, 'Item ID', 40, {required: true}) : newId();
    const name = cleanText(item.name, 'Menu item name', 90, {required: true});
    const category = cleanText(item.category || 'Meals', 'Category', 40, {required: true});
    const description = cleanText(item.description, 'Description', 250);
    const price = money(item.price, 'Price');
    const available = item.available === false ? 0 : 1;
    const ts = localTimestamp();
    if (item.id) {
      if (!this.db.prepare('SELECT 1 FROM menu_items WHERE id=?').get(id)) throw new Error('Menu item was not found.');
      this.db.prepare('UPDATE menu_items SET name=?,category=?,description=?,price=?,available=?,updated_at=? WHERE id=?')
        .run(name, category, description, price, available, ts, id);
    } else {
      this.db.prepare('INSERT INTO menu_items(id,name,category,description,price,available,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(id, name, category, description, price, available, ts, ts);
    }
    this.audit(userId, item.id ? 'update' : 'create', 'menu_item', id, `${name} · LKR ${price}`);
    return this.menuList({includeUnavailable: true}).find(x => x.id === id);
  }
  archiveMenu(userId, id) {
    const item = this.db.prepare('SELECT name FROM menu_items WHERE id=?').get(id);
    if (!item) throw new Error('Menu item was not found.');
    this.db.prepare('UPDATE menu_items SET available=0,updated_at=? WHERE id=?').run(localTimestamp(), id);
    this.audit(userId, 'archive', 'menu_item', id, item.name);
    return true;
  }

  listCustomers(search = '') {
    const q = `%${cleanText(search, 'Search', 100)}%`;
    return this.db.prepare(`SELECT c.*,(SELECT COUNT(*) FROM orders o WHERE o.customer_id=c.id) AS order_count
      FROM customers c WHERE c.archived=0 AND (c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ?)
      ORDER BY c.updated_at DESC LIMIT 300`).all(q, q, q).map(c => ({
      id: c.id, name: c.name, phone: c.phone, email: c.email, address: c.address,
      note: c.note, orderCount: c.order_count, createdAt: c.created_at
    }));
  }
  saveCustomer(userId, input) {
    const id = input.id ? cleanText(input.id, 'Customer ID', 40, {required: true}) : newId();
    const name = cleanText(input.name, 'Customer name', 90, {required: true});
    const phone = cleanText(input.phone, 'Phone', 30);
    const email = cleanText(input.email, 'Email', 120);
    const address = cleanText(input.address, 'Address', 250);
    const note = cleanText(input.note, 'Note', 300);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
    const ts = localTimestamp();
    if (input.id) {
      const result = this.db.prepare(`UPDATE customers SET name=?,phone=?,email=?,address=?,note=?,updated_at=?
        WHERE id=? AND archived=0`).run(name, phone, email, address, note, ts, id);
      if (!result.changes) throw new Error('Customer was not found.');
    } else this.db.prepare('INSERT INTO customers(id,name,phone,email,address,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(id, name, phone, email, address, note, ts, ts);
    this.audit(userId, input.id ? 'update' : 'create', 'customer', id, name);
    return this.listCustomers(name).find(x => x.id === id);
  }
  archiveCustomer(userId, id) {
    const result = this.db.prepare('UPDATE customers SET archived=1,updated_at=? WHERE id=? AND archived=0').run(localTimestamp(), id);
    if (!result.changes) throw new Error('Customer was not found.');
    this.audit(userId, 'archive', 'customer', id, 'Customer archived. Order history retained.');
    return true;
  }
  customerHistory(id) {
    return this.listOrders({customerId: id, limit: 100});
  }

  listOrders({search = '', status = '', date = '', customerId = '', limit = 250} = {}) {
    const terms = [], params = [];
    if (search) { terms.push('(o.order_no LIKE ? OR o.customer_name LIKE ? OR o.customer_phone LIKE ?)'); const q = `%${cleanText(search, 'Search', 100)}%`; params.push(q, q, q); }
    if (status && status !== 'all') { terms.push('o.status=?'); params.push(status); }
    if (date) { terms.push('substr(o.created_at,1,10)=?'); params.push(date); }
    if (customerId) { terms.push('o.customer_id=?'); params.push(customerId); }
    params.push(Math.min(Math.max(Number(limit) || 250, 1), 1000));
    const rows = this.db.prepare(`SELECT o.*,
      COALESCE((SELECT SUM(CASE WHEN kind='payment' THEN amount ELSE -amount END) FROM payments p WHERE p.order_id=o.id),0) AS paid
      FROM orders o ${terms.length ? 'WHERE '+terms.join(' AND ') : ''} ORDER BY o.created_at DESC LIMIT ?`).all(...params);
    return rows.map(o => ({id:o.id, orderNo:o.order_no, customerId:o.customer_id, customerName:o.customer_name,
      customerPhone:o.customer_phone, orderType:o.order_type, status:o.status, subtotal:o.subtotal, discount:o.discount,
      deliveryFee:o.delivery_fee, taxAmount:o.tax_amount, total:o.total, paid:o.paid,
      balance:Math.max(0,o.total-o.paid), paymentStatus:o.paid<=0?'unpaid':o.paid<o.total?'partial':'paid',
      address:o.address, deliveryArea:o.delivery_area, notes:o.notes, createdAt:o.created_at}));
  }
  getOrder(id) {
    const o = this.db.prepare(`SELECT o.*, COALESCE((SELECT SUM(CASE WHEN kind='payment' THEN amount ELSE -amount END)
      FROM payments p WHERE p.order_id=o.id),0) AS paid FROM orders o WHERE o.id=?`).get(id);
    if (!o) throw new Error('Order was not found.');
    const items = this.db.prepare('SELECT item_name AS name,unit_price AS unitPrice,quantity,line_total AS lineTotal FROM order_items WHERE order_id=?').all(id);
    const payments = this.db.prepare('SELECT id,amount,method,kind,note,created_at AS createdAt FROM payments WHERE order_id=? ORDER BY created_at').all(id);
    return {id:o.id,orderNo:o.order_no,customerId:o.customer_id,customerName:o.customer_name,customerPhone:o.customer_phone,
      customerEmail:o.customer_email,orderType:o.order_type,deliveryArea:o.delivery_area,address:o.address,status:o.status,
      subtotal:o.subtotal,discount:o.discount,deliveryFee:o.delivery_fee,taxAmount:o.tax_amount,total:o.total,paid:o.paid,
      balance:Math.max(0,o.total-o.paid),paymentStatus:o.paid<=0?'unpaid':o.paid<o.total?'partial':o.paid===o.total?'paid':'overpaid',
      notes:o.notes,createdAt:o.created_at,updatedAt:o.updated_at,cancelledReason:o.cancelled_reason,items,payments};
  }
  createOrder(userId, input) {
    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 80) throw new Error('Add at least one menu item.');
    const type = ['dine_in','takeaway','delivery'].includes(input.orderType) ? input.orderType : null;
    if (!type) throw new Error('Choose dine-in, takeaway or delivery.');
    const customerName = cleanText(input.customerName, 'Customer name', 90);
    const customerPhone = cleanText(input.customerPhone, 'Phone', 30);
    const customerEmail = cleanText(input.customerEmail, 'Email', 120);
    const address = cleanText(input.address, 'Delivery address', 250);
    const deliveryArea = cleanText(input.deliveryArea, 'Delivery area', 100);
    const notes = cleanText(input.notes, 'Order note', 300);
    if (type === 'delivery' && !address) throw new Error('Add the delivery address.');
    if (type === 'delivery' && !customerPhone) throw new Error('Add a phone number for delivery.');
    if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) throw new Error('Enter a valid email address.');
    const discount = money(input.discount || 0, 'Discount');
    const settings = this.settings();
    const menuGet = this.db.prepare('SELECT id,name,price FROM menu_items WHERE id=? AND available=1');
    const lines = input.items.map(row => {
      const item = menuGet.get(cleanText(row.menuItemId, 'Menu item', 40, {required:true}));
      if (!item) throw new Error('One of the selected dishes is unavailable. Refresh the menu and try again.');
      const quantity = Number(row.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 200) throw new Error(`Set a quantity from 1 to 200 for ${item.name}.`);
      return {...item, quantity, lineTotal:item.price*quantity};
    });
    const subtotal = lines.reduce((sum, x) => sum + x.lineTotal, 0);
    if (discount > subtotal) throw new Error('Discount cannot exceed the food total.');
    const deliveryFee = type === 'delivery' && input.outsideTown === true ? money(settings.delivery_fee || 0, 'Delivery fee') : 0;
    const taxRate = Number(settings.tax_percent || 0);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) throw new Error('Check the tax rate in business settings.');
    const taxAmount = Math.round((subtotal - discount + deliveryFee) * taxRate / 100);
    const total = subtotal - discount + deliveryFee + taxAmount;
    const paidNow = input.paidNow == null || input.paidNow === '' ? 0 : money(input.paidNow,'Amount paid');
    if (paidNow > total) throw new Error('Payment cannot exceed the order total.');
    const paymentMethod = paidNow > 0 && ['cash','card','bank','online'].includes(input.paymentMethod) ? input.paymentMethod : null;
    if (paidNow > 0 && !paymentMethod) throw new Error('Choose a payment method for the amount paid.');
    const id = newId(), stamp = localTimestamp(), d = stamp.slice(0, 10).replaceAll('-','');
    const orderNo = `PH-${d}-${String(this.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE order_no LIKE ?").get(`PH-${d}-%`).n + 1).padStart(3,'0')}`;
    const insert = () => this.transaction(() => {
      let customerId = null;
      if (customerName || customerPhone || customerEmail) {
        const found = customerPhone ? this.db.prepare('SELECT id FROM customers WHERE phone=? AND archived=0 ORDER BY updated_at DESC LIMIT 1').get(customerPhone) : null;
        customerId = found?.id || newId();
        if (found) this.db.prepare(`UPDATE customers SET name=CASE WHEN ?='' THEN name ELSE ? END,
          email=CASE WHEN ?='' THEN email ELSE ? END,address=CASE WHEN ?='' THEN address ELSE ? END,updated_at=? WHERE id=?`)
          .run(customerName, customerName, customerEmail, customerEmail, address, address, stamp, customerId);
        else this.db.prepare('INSERT INTO customers(id,name,phone,email,address,note,created_at,updated_at) VALUES(?,?,?,?,?,\'\',?,?)')
          .run(customerId, customerName || 'Guest', customerPhone, customerEmail, address, stamp, stamp);
      }
      this.db.prepare(`INSERT INTO orders(id,order_no,customer_id,customer_name,customer_phone,customer_email,order_type,
        delivery_area,address,status,subtotal,discount,delivery_fee,tax_amount,total,notes,created_by,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,'received',?,?,?,?,?,?,?,?,?)`).run(id,orderNo,customerId,customerName,customerPhone,customerEmail,
          type,deliveryArea,address,subtotal,discount,deliveryFee,taxAmount,total,notes,userId,stamp,stamp);
      const addLine = this.db.prepare('INSERT INTO order_items(id,order_id,menu_item_id,item_name,unit_price,quantity,line_total) VALUES(?,?,?,?,?,?,?)');
      for (const line of lines) addLine.run(newId(),id,line.id,line.name,line.price,line.quantity,line.lineTotal);
      if (paidNow > 0) this.db.prepare("INSERT INTO payments(id,order_id,amount,method,kind,note,created_by,created_at) VALUES(?,?,?,?, 'payment','At order',?,?)")
        .run(newId(),id,paidNow,paymentMethod,userId,stamp);
      this.audit(userId, 'create', 'order', id, `${orderNo} · LKR ${total}${paidNow ? ` · paid ${paidNow}` : ''}`);
    });
    insert();
    return this.getOrder(id);
  }
  changeOrderStatus(userId, role, id, status) {
    const allowed = ['received','preparing','ready','out_for_delivery','completed','cancelled'];
    if (!allowed.includes(status)) throw new Error('Choose a valid order status.');
    const order = this.getOrder(id);
    if (order.status === 'cancelled') throw new Error('Cancelled orders cannot be changed.');
    if (status === 'cancelled' && !isFullAccessRole(role)) throw new Error('Only an owner or developer can cancel an order.');
    if (role === 'kitchen' && !['preparing','ready'].includes(status)) throw new Error('Kitchen staff can mark an order as preparing or ready.');
    this.db.prepare('UPDATE orders SET status=?,updated_at=? WHERE id=?').run(status,localTimestamp(),id);
    this.audit(userId, 'status_change', 'order', id, `${order.status} → ${status}`);
    return this.getOrder(id);
  }
  cancelOrder(userId,id,reason) {
    const order=this.getOrder(id);
    if(order.status==='cancelled')throw new Error('This order is already cancelled.');
    const note=cleanText(reason,'Cancellation reason',180,{required:true}),stamp=localTimestamp();
    this.db.prepare("UPDATE orders SET status='cancelled',cancelled_reason=?,updated_at=? WHERE id=?").run(note,stamp,id);
    this.audit(userId,'cancel','order',id,`${order.orderNo} · ${note}`);
    return this.getOrder(id);
  }
  addPayment(userId, id, input) {
    const order = this.getOrder(id);
    if (order.status === 'cancelled') throw new Error('Payments cannot be added to a cancelled order.');
    const amount = money(input.amount, 'Amount');
    if (amount <= 0) throw new Error('Amount must be greater than zero.');
    const method = ['cash','card','bank','online'].includes(input.method) ? input.method : null;
    if (!method) throw new Error('Choose a payment method.');
    const kind = input.kind === 'refund' ? 'refund' : 'payment';
    if (kind === 'refund' && amount > order.paid) throw new Error('A refund cannot exceed the amount already paid.');
    if (kind === 'payment' && amount > order.balance) throw new Error('Payment cannot exceed the outstanding balance.');
    const idPayment = newId(), stamp = localTimestamp(), note = cleanText(input.note, 'Payment note', 160);
    this.transaction(() => {
      this.db.prepare('INSERT INTO payments(id,order_id,amount,method,kind,note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(idPayment,id,amount,method,kind,note,userId,stamp);
      this.db.prepare('UPDATE orders SET updated_at=? WHERE id=?').run(stamp,id);
      this.audit(userId, kind, 'order', id, `LKR ${amount} · ${method}`);
    });
    return this.getOrder(id);
  }

  stockList(search = '') {
    const q = `%${cleanText(search, 'Search', 100)}%`;
    return this.db.prepare('SELECT * FROM stock_items WHERE name LIKE ? ORDER BY name').all(q)
      .map(x => ({id:x.id,name:x.name,unit:x.unit,quantity:x.quantity,reorderLevel:x.reorder_level,
        low:x.quantity<=x.reorder_level,updatedAt:x.updated_at}));
  }
  saveStockItem(userId, input) {
    const id = input.id ? cleanText(input.id, 'Stock ID', 40, {required:true}) : newId();
    const name = cleanText(input.name, 'Item name', 90, {required:true});
    const unit = cleanText(input.unit || 'units', 'Unit', 24, {required:true});
    const reorderLevel = Number(input.reorderLevel || 0), quantity = input.id == null ? Number(input.quantity || 0) : null;
    if (!Number.isFinite(reorderLevel) || reorderLevel < 0 || reorderLevel > 100000000) throw new Error('Enter a valid reorder level.');
    if (input.id) {
      const result = this.db.prepare('UPDATE stock_items SET name=?,unit=?,reorder_level=?,updated_at=? WHERE id=?')
        .run(name,unit,reorderLevel,localTimestamp(),id);
      if (!result.changes) throw new Error('Stock item was not found.');
    } else {
      if (!Number.isFinite(quantity) || quantity < 0 || quantity > 100000000) throw new Error('Enter a valid opening stock quantity.');
      this.transaction(() => {
        this.db.prepare('INSERT INTO stock_items(id,name,unit,quantity,reorder_level,updated_at) VALUES(?,?,?,?,?,?)')
          .run(id,name,unit,quantity,reorderLevel,localTimestamp());
        if (quantity > 0) this.db.prepare(`INSERT INTO stock_movements(id,stock_item_id,item_name,direction,quantity,
          previous_quantity,new_quantity,reason,created_by,created_at) VALUES(?,?,?,'in',?,0,?,'Opening balance',?,?)`)
          .run(newId(),id,name,quantity,quantity,userId,localTimestamp());
      });
    }
    this.audit(userId, input.id ? 'update' : 'create', 'stock_item', id, name);
    return this.stockList(name).find(x => x.id === id);
  }
  adjustStock(userId, id, input) {
    const item = this.db.prepare('SELECT * FROM stock_items WHERE id=?').get(id);
    if (!item) throw new Error('Stock item was not found.');
    const direction = ['in','out','set'].includes(input.direction) ? input.direction : null;
    if (!direction) throw new Error('Choose stock in, stock out, or set count.');
    const quantity = Number(input.quantity), reason = cleanText(input.reason, 'Reason', 140, {required:true});
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000000) throw new Error('Enter a quantity greater than zero.');
    const next = direction === 'set' ? quantity : direction === 'in' ? item.quantity + quantity : item.quantity - quantity;
    if (next < 0) throw new Error('Stock cannot go below zero.');
    this.transaction(() => {
      this.db.prepare('UPDATE stock_items SET quantity=?,updated_at=? WHERE id=?').run(next,localTimestamp(),id);
      this.db.prepare(`INSERT INTO stock_movements(id,stock_item_id,item_name,direction,quantity,previous_quantity,new_quantity,reason,created_by,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(newId(),id,item.name,direction,quantity,item.quantity,next,reason,userId,localTimestamp());
      this.audit(userId, 'stock_adjustment', 'stock_item', id, `${direction} ${quantity} ${item.unit} · ${reason}`);
    });
    return this.stockList(item.name).find(x => x.id === id);
  }
  deleteStockItem(userId, id) {
    const item = this.db.prepare('SELECT name FROM stock_items WHERE id=?').get(id);
    if (!item) throw new Error('Stock item was not found.');
    this.transaction(() => {
      this.db.prepare('INSERT INTO stock_movements(id,stock_item_id,item_name,direction,quantity,previous_quantity,new_quantity,reason,created_by,created_at) VALUES(?,?,? ,\'set\',0,(SELECT quantity FROM stock_items WHERE id=?),0,\'Item archived\',?,?)')
        .run(newId(),null,item.name,id,userId,localTimestamp());
      this.db.prepare('DELETE FROM stock_items WHERE id=?').run(id);
      this.audit(userId,'delete','stock_item',id,item.name);
    });
    return true;
  }
  stockHistory(limit=250) {
    return this.db.prepare('SELECT * FROM stock_movements ORDER BY created_at DESC LIMIT ?').all(Math.min(Math.max(limit,1),1000))
      .map(x => ({id:x.id,itemName:x.item_name,direction:x.direction,quantity:x.quantity,previousQuantity:x.previous_quantity,
        newQuantity:x.new_quantity,reason:x.reason,createdAt:x.created_at}));
  }

  reports({from='',to=''}={}) {
    const start = from || localDate(), end = to || start;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) throw new Error('Choose a valid date range.');
    const rows = this.db.prepare(`SELECT o.*,
      COALESCE((SELECT SUM(CASE WHEN kind='payment' THEN amount ELSE -amount END) FROM payments p WHERE p.order_id=o.id),0) AS paid
      FROM orders o WHERE substr(o.created_at,1,10)>=? AND substr(o.created_at,1,10)<=? AND o.status!='cancelled'
      ORDER BY o.created_at DESC`).all(start,end);
    const orders = rows.map(o => ({...this.listOrders({search:o.order_no,limit:1})[0]}));
    const sales = rows.reduce((sum,x) => sum+x.total,0);
    const paid = rows.reduce((sum,x) => sum+Math.max(0,x.paid),0);
    const dishes = this.db.prepare(`SELECT i.item_name AS name,SUM(i.quantity) AS quantity,SUM(i.line_total) AS total
      FROM order_items i JOIN orders o ON o.id=i.order_id WHERE substr(o.created_at,1,10)>=? AND substr(o.created_at,1,10)<=? AND o.status!='cancelled'
      GROUP BY i.item_name ORDER BY quantity DESC`).all(start,end);
    const methods = this.db.prepare(`SELECT method,SUM(CASE WHEN kind='payment' THEN amount ELSE -amount END) AS total
      FROM payments p JOIN orders o ON o.id=p.order_id WHERE substr(o.created_at,1,10)>=? AND substr(o.created_at,1,10)<=? GROUP BY method`).all(start,end);
    return {from:start,to:end,orderCount:rows.length,sales,paid,balance:Math.max(0,sales-paid),orders,dishes,methods};
  }
  reportCsv({from='',to=''}={}) {
    const report = this.reports({from,to});
    const header = ['Order','Date','Customer','Phone','Type','Status','Subtotal (LKR)','Discount (LKR)','Delivery (LKR)','Tax (LKR)','Total (LKR)','Paid (LKR)','Balance (LKR)'];
    const lines = [header.map(csvCell).join(',')];
    for (const o of report.orders) lines.push([o.orderNo,o.createdAt,o.customerName,o.customerPhone,o.orderType,o.status,o.subtotal,o.discount,o.deliveryFee,o.taxAmount,o.total,o.paid,o.balance].map(csvCell).join(','));
    return `\uFEFF${lines.join('\r\n')}`;
  }
  auditList(limit=250) {
    return this.db.prepare(`SELECT a.*,u.display_name FROM audit_log a JOIN users u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT ?`)
      .all(Math.min(Math.max(limit,1),1000)).map(x => ({id:x.id,staff:x.display_name,action:x.action,entity:x.entity,entityId:x.entity_id,details:x.details,createdAt:x.created_at}));
  }

  saveSettings(userId, input) {
    const allowed = ['business_name','phone','location','delivery_area','delivery_fee','tax_percent','receipt_footer','smtp_host','smtp_port','smtp_user','smtp_from','smtp_secure','backup_retention','update_feed'];
    const updates = {};
    for (const key of allowed) if (Object.hasOwn(input,key)) updates[key] = cleanText(input[key], key.replaceAll('_',' '), key==='receipt_footer'?180: key==='update_feed'?300:120);
    if (Object.hasOwn(updates,'delivery_fee')) updates.delivery_fee = String(money(Number(updates.delivery_fee),'Delivery fee'));
    if (Object.hasOwn(updates,'smtp_port') && updates.smtp_port && (!/^\d{1,5}$/.test(updates.smtp_port) || Number(updates.smtp_port)>65535)) throw new Error('Enter a valid email port number.');
    if (Object.hasOwn(updates,'smtp_from') && updates.smtp_from && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updates.smtp_from)) throw new Error('Enter a valid sender email address.');
    if (Object.hasOwn(updates,'smtp_secure')) updates.smtp_secure = String(updates.smtp_secure === 'true');
    if (Object.hasOwn(updates,'update_feed') && updates.update_feed) {
      let url;
      try { url = new URL(updates.update_feed); } catch { throw new Error('Enter a valid HTTPS update feed URL.'); }
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Update feeds must use HTTPS and cannot contain credentials or query strings.');
      updates.update_feed = url.href.replace(/\/$/,'');
    }
    if (Object.hasOwn(updates,'tax_percent')) {
      const tax = Number(updates.tax_percent);
      if (!Number.isFinite(tax) || tax < 0 || tax > 100) throw new Error('Tax must be between 0 and 100 percent.');
      updates.tax_percent = String(tax);
    }
    if (Object.hasOwn(updates,'backup_retention')) {
      const days = Number(updates.backup_retention);
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('Keep backups for 1–365 days.');
      updates.backup_retention = String(days);
    }
    const upsert = this.db.prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    for (const [key,value] of Object.entries(updates)) upsert.run(key,value);
    this.audit(userId,'update','settings','restaurant',Object.keys(updates).join(', '));
    return this.settings();
  }
  saveEncryptedSetting(userId, key, value) {
    const upsert = this.db.prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    upsert.run(key,String(value));
    this.audit(userId,'update','settings',key,'Encrypted mail credential changed.');
  }
  getSecret(key) { return this.db.prepare('SELECT value FROM app_settings WHERE key=?').get(key)?.value || ''; }
  logEmail(userId, orderId, recipient, status, message) {
    this.db.prepare('INSERT INTO email_log(id,order_id,recipient,status,message,created_by,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(newId(),orderId,recipient,status,String(message||'').slice(0,300),userId,localTimestamp());
    this.audit(userId, status==='sent'?'email_sent':'email_failed', 'order', orderId, `${recipient} · ${String(message||'').slice(0,100)}`);
  }
  mailLog(limit=100) {
    return this.db.prepare(`SELECT e.*,o.order_no,u.display_name FROM email_log e
      JOIN orders o ON o.id=e.order_id JOIN users u ON u.id=e.created_by ORDER BY e.created_at DESC LIMIT ?`)
      .all(Math.min(Math.max(limit,1),500)).map(x=>({id:x.id,orderNo:x.order_no,recipient:x.recipient,status:x.status,
        message:x.message,staff:x.display_name,createdAt:x.created_at}));
  }

  staffList() {
    return this.db.prepare('SELECT id,username,display_name,role,active,created_at FROM users ORDER BY role,display_name').all()
      .map(x=>({id:x.id,username:x.username,displayName:x.display_name,role:x.role,active:!!x.active,createdAt:x.created_at}));
  }
  createStaff(actorId,input) {
    const username = cleanText(input.username,'Username',32,{required:true}), display = cleanText(input.displayName,'Name',80,{required:true});
    const role = ['developer','manager','cashier','kitchen'].includes(input.role) ? input.role : null;
    const password = String(input.password||'');
    if (!/^[\p{L}\p{N}._-]{3,32}$/u.test(username)) throw new Error('Use 3–32 letters, numbers, dots, dashes or underscores.');
    if (!role) throw new Error('Choose developer, manager, cashier or kitchen.');
    if (password.length < 10 || password.length > 200) throw new Error('Choose a password that is at least 10 characters long.');
    const id=newId(),salt=crypto.randomBytes(16).toString('hex'),hash=crypto.scryptSync(password,salt,64).toString('hex');
    this.db.prepare('INSERT INTO users(id,username,display_name,role,salt,password_hash,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(id,username,display,role,salt,hash,localTimestamp());
    this.audit(actorId,'create','staff',id,`${display} · ${role}`);
    return this.staffList().find(x=>x.id===id);
  }
  setStaffActive(actorId,id,active) {
    if (id===actorId && !active) throw new Error('You cannot disable the account you are using.');
    const user=this.db.prepare('SELECT display_name,role FROM users WHERE id=?').get(id);
    if (!user) throw new Error('Staff account was not found.');
    if (user.role==='owner') throw new Error('The owner account cannot be disabled here.');
    this.db.prepare('UPDATE users SET active=? WHERE id=?').run(active?1:0,id);
    this.audit(actorId,active?'enable':'disable','staff',id,user.display_name);
    return this.staffList();
  }

  close() { if (!this.closed) {this.db.close();this.closed=true;} }
  integrityCheck() {
    const result=this.db.prepare('PRAGMA integrity_check').get().integrity_check;
    return result==='ok';
  }
  async backup(destination) {
    const target=path.resolve(destination);
    if(target===path.resolve(this.filePath))throw new Error('Choose a different file for the backup.');
    if(fs.existsSync(target))throw new Error('A backup file already exists at this location. Choose a new name.');
    fs.mkdirSync(path.dirname(target),{recursive:true});
    const quoted=target.replaceAll("'","''");
    this.db.exec(`VACUUM main INTO '${quoted}'`);
  }
  markAutoBackup(date) { this.db.prepare("UPDATE app_settings SET value=? WHERE key='last_auto_backup'").run(date); }
  cleanOldBackups(directory, retentionDays) {
    const cutoff=Date.now()-Number(retentionDays)*86400000;
    for (const f of fs.readdirSync(directory,{withFileTypes:true})) {
      if (!f.isFile() || !/^polkatu-\d{4}-\d{2}-\d{2}(?:-pre-restore|-pre-migration)?(?:-\d+)?\.sqlite$/i.test(f.name)) continue;
      const full=path.join(directory,f.name);
      try { if (fs.statSync(full).mtimeMs<cutoff) fs.unlinkSync(full); } catch {}
    }
  }
  saveFileCsv(destination, content) { fs.writeFileSync(destination,content,{encoding:'utf8'}); }
  prepareRestore(source, backupDirectory) {
    const candidate=new DatabaseSync(source,{readOnly:true,enableForeignKeyConstraints:true});
    try {
      const good=candidate.prepare('PRAGMA integrity_check').get().integrity_check==='ok';
      const tables=candidate.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get();
      if (!good || !tables) throw new Error('This file is not a valid Polkatu Handa Manager backup.');
      if (!candidate.prepare("SELECT 1 FROM users WHERE role IN ('owner','developer') AND active=1 LIMIT 1").get()) throw new Error('This backup does not contain an active full-access account.');
      let backupPath=path.join(backupDirectory,`polkatu-${localDate()}-pre-restore.sqlite`);
      if(fs.existsSync(backupPath))backupPath=backupPath.replace(/\.sqlite$/,`-${Date.now()}.sqlite`);
      candidate.close();
      return {source,backupPath};
    } catch (error) { try{candidate.close();}catch{} throw error; }
  }
}

module.exports = {RestaurantDatabase, ROLE_PERMISSIONS, roleHasPermission, isFullAccessRole, SCHEMA_VERSION:VERSION, localTimestamp, localDate, cleanText};
