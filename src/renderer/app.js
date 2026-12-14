const api=window.restaurantApp;
const $=selector=>document.querySelector(selector);
const state={token:null,user:null,settings:null,view:'overview',settingsTab:'restaurant',dashboard:null,menuCache:[],orderDraft:{},
  orderFilters:{search:'',status:'all',date:''},reportRange:{},cart:{},orderType:'takeaway',deliveryArea:'town',
  stockSearch:'',customerSearch:'',menuSearch:'',lastUpdate:{state:'idle',message:'No update check yet.'}};

function esc(value){return String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');}
function money(value){return `Rs. ${Number(value||0).toLocaleString('en-LK')}`;}
function dateLabel(value,withTime=false){
  if(!value)return '—';
  const normalized=String(value).replace(' ','T');
  const date=/Z$|[+-]\d{2}:\d{2}$/.test(normalized)?new Date(normalized):new Date(normalized+'+05:30');
  if(Number.isNaN(date.valueOf()))return esc(value);
  return new Intl.DateTimeFormat('en-LK',withTime?{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}:{day:'numeric',month:'long',year:'numeric'}).format(date);
}
function initials(value){return String(value||'P').split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join('').toUpperCase();}
function can(permission){const permissions=state.user?.permissions||[];return permissions.includes('*')||permissions.includes(permission);}
function isFullAccessRole(role){return role==='owner'||role==='developer';}
function roleLabel(role){return role==='developer'?'Developer':role==='owner'?'Owner':role;}
function titleFor(view){return ({overview:'Today',orders:'Orders',kitchen:'Kitchen queue',newOrder:'New order',menu:'Menu',customers:'Customers',stock:'Stock',reports:'Reports',settings:'Business settings'})[view]||'Today';}
function niceStatus(status){return String(status||'').replaceAll('_',' ');}
function badge(status,label){return `<span class="badge ${esc(status)}">${esc(label||niceStatus(status))}</span>`;}
function showToast(message,detail='',error=false){
  const region=$('#toast-region'),toast=document.createElement('div');toast.className=`toast${error?' error':''}`;
  const text=document.createElement('span');text.textContent=message;toast.append(text);
  if(detail){const small=document.createElement('span');small.className='toast-detail';small.textContent=detail;toast.append(small);}
  region.append(toast);setTimeout(()=>toast.remove(),4200);
}
function moneyField(value=0,name='amount',label='Amount (Rs.)',required=true){return `<div class="field"><label for="${esc(name)}">${esc(label)}</label><input class="input money-input" id="${esc(name)}" name="${esc(name)}" type="number" min="0" step="1" value="${esc(value)}" ${required?'required':''}></div>`;}

async function boot(){
  try{const status=await api.setupStatus();$('#auth-root').hidden=false;
    if(status.required)renderAuth('setup');else renderAuth('login');
  }catch(error){$('#auth-root').hidden=false;renderAuth('login',error.message);}
}
function renderAuth(mode,initialError=''){
  const slot=$('#auth-form-slot');
  if(mode==='setup'){
    slot.innerHTML=`<span class="eyebrow">FIRST TIME HERE?</span><h2>Create the owner account</h2><p class="intro">Set up the first account to get started. Choose a strong password and keep it somewhere safe; no default password is used.</p>
      <div id="auth-error" class="auth-error" ${initialError?'':'hidden'}>${esc(initialError)}</div>
      <form id="owner-form"><div class="field"><label for="owner-name">Your name</label><input class="input" id="owner-name" name="displayName" autocomplete="name" required maxlength="80" placeholder="Restaurant owner"></div>
      <div class="field"><label for="owner-username">Sign-in name</label><input class="input" id="owner-username" name="username" autocomplete="username" required minlength="3" maxlength="32" placeholder="Choose a username"></div>
      <div class="field"><label for="owner-password">Password</label><input class="input" id="owner-password" name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="200" placeholder="At least 10 characters"></div>
      <div class="field"><label for="owner-confirm">Confirm password</label><input class="input" id="owner-confirm" name="confirm" type="password" autocomplete="new-password" required minlength="10" maxlength="200" placeholder="Enter it once more"></div>
      <button class="btn btn-primary" type="submit">Create owner account <span>→</span></button></form>`;
  }else{
    slot.innerHTML=`<span class="eyebrow">WELCOME BACK</span><h2>Sign in to your restaurant</h2><p class="intro">Pick up the day where your team left off.</p>
      <div id="auth-error" class="auth-error" ${initialError?'':'hidden'}>${esc(initialError)}</div>
      <form id="login-form"><div class="field"><label for="login-username">Sign-in name</label><input class="input" id="login-username" name="username" autocomplete="username" required maxlength="32" placeholder="Your username"></div>
      <div class="field"><label for="login-password">Password</label><input class="input" id="login-password" name="password" type="password" autocomplete="current-password" required maxlength="200" placeholder="Your password"></div>
      <button class="btn btn-primary" type="submit">Sign in <span>→</span></button></form>`;
  }
  const form=slot.querySelector('form');form.addEventListener('submit',async event=>{
    event.preventDefault();const data=Object.fromEntries(new FormData(form).entries());
    const errorBox=$('#auth-error');errorBox.hidden=true;
    try{
      if(mode==='setup'){
        if(data.password!==data.confirm)throw new Error('Those passwords do not match.');
        const session=await api.setupOwner(data);state.token=session.token;state.user=session.user;
        showToast('Owner account created','Your restaurant is ready to set up.');
      }else{const session=await api.login(data);state.token=session.token;state.user=session.user;}
      await enterWorkspace();
    }catch(error){errorBox.textContent=error.message;errorBox.hidden=false;}
  });
}
async function enterWorkspace(){
  const info=await api.bootstrap(state.token);state.user=info.user;state.settings=info.settings;state.dashboard=info.dashboard;
  $('#auth-root').hidden=true;$('#app-shell').hidden=false;
  $('#footer-location').textContent=`${state.settings.location||'Anuradhapura'} · Sri Lanka`;
  $('#top-date').textContent=new Intl.DateTimeFormat('en-LK',{weekday:'short',day:'numeric',month:'short'}).format(new Date());
  $('#profile-button').innerHTML=`<span class="avatar">${esc(initials(state.user.displayName))}</span><span class="profile-meta"><b>${esc(state.user.displayName)}</b><small>${esc(roleLabel(state.user.role))}</small></span><span class="profile-chevron">⌄</span>`;
  $('#main-nav').innerHTML=navItems().map(x=>`<button class="nav-link ${x.id===state.view?'active':''}" data-view="${x.id}"><span class="nav-icon">${x.icon}</span><span>${esc(x.label)}</span>${x.id==='orders'&&state.dashboard.active?`<span class="nav-count">${state.dashboard.active}</span>`:''}</button>`).join('');
  $('#crumb').textContent=state.settings.business_name?.toUpperCase()||'WORKSPACE';
  const newButton=$('[data-action="new-order"]');if(newButton)newButton.hidden=!can('orders.create');
  await renderView();
}
function navItems(){
  const all=[
    {id:'overview',label:'Today',icon:'◷',show:can('dashboard')},
    {id:'orders',label:'Orders',icon:'▤',show:can('orders.view')&&state.user.role!=='kitchen'},
    {id:'kitchen',label:'Kitchen queue',icon:'♨',show:state.user.role==='kitchen'},
    {id:'menu',label:'Menu',icon:'✥',show:can('menu.manage')},
    {id:'customers',label:'Customers',icon:'♙',show:can('customers.manage')},
    {id:'stock',label:'Stock',icon:'▧',show:can('stock.manage')},
    {id:'reports',label:'Reports',icon:'▥',show:can('reports.view')},
    {id:'settings',label:'Settings',icon:'⚙',show:isFullAccessRole(state.user.role)}
  ];return all.filter(x=>x.show);
}
async function navigate(view){
  if(view==='newOrder'&&!can('orders.create'))return;
  if(view==='menu'&&!can('menu.manage')||view==='customers'&&!can('customers.manage')||view==='stock'&&!can('stock.manage')||view==='reports'&&!can('reports.view')||view==='settings'&&!isFullAccessRole(state.user.role)){
    showToast('That section is not available to your staff role','',true);return;
  }
  state.view=view;$('#main-view').scrollTop=0;await renderView();
}
async function renderView(){
  $('#page-title').textContent=titleFor(state.view);
  $('#main-nav').querySelectorAll('.nav-link').forEach(x=>x.classList.toggle('active',x.dataset.view===state.view));
  try{
    const container=$('#main-view');
    if(state.view==='overview')container.innerHTML=await renderOverview();
    else if(state.view==='orders')container.innerHTML=await renderOrders();
    else if(state.view==='kitchen')container.innerHTML=await renderKitchen();
    else if(state.view==='newOrder')container.innerHTML=await renderNewOrder();
    else if(state.view==='menu')container.innerHTML=await renderMenu();
    else if(state.view==='customers')container.innerHTML=await renderCustomers();
    else if(state.view==='stock')container.innerHTML=await renderStock();
    else if(state.view==='reports')container.innerHTML=await renderReports();
    else if(state.view==='settings')container.innerHTML=await renderSettings();
    container.focus({preventScroll:true});
  }catch(error){$('#main-view').innerHTML=`<div class="empty-state"><span class="empty-icon">!</span><h3>Couldn’t load this page</h3><p>${esc(error.message)}</p><button class="btn btn-secondary btn-small" data-action="reload-view">Try again</button></div>`;}
}
function pageHeading(title,description,action=''){
  return `<div class="page-heading"><div><h2>${esc(title)}</h2><p>${esc(description)}</p></div>${action?`<div class="heading-actions">${action}</div>`:''}</div>`;
}
function emptyState(icon,title,description,action=''){
  return `<div class="empty-state"><span class="empty-icon">${icon}</span><h3>${esc(title)}</h3><p>${esc(description)}</p>${action}</div>`;
}
function orderRows(rows){
  if(!rows.length)return '';
  return rows.map(o=>`<tr data-action="order-detail" data-id="${esc(o.id)}"><td><span class="table-primary">${esc(o.orderNo)}</span><span class="table-secondary">${dateLabel(o.createdAt,true)}</span></td>
    <td>${esc(o.customerName||'Walk-in')}<span class="table-secondary">${esc(o.customerPhone||({dine_in:'Dine in',takeaway:'Takeaway',delivery:'Delivery'}[o.orderType]))}</span></td>
    <td>${badge(o.status)}</td><td>${badge(o.paymentStatus)}</td><td class="price">${money(o.total)}</td><td class="muted">${o.balance?money(o.balance):'—'}</td></tr>`).join('');
}
async function renderOverview(){
  const response=await api.refresh(state.token);state.dashboard=response.dashboard;state.user=response.user;
  const d=state.dashboard;
  return `${pageHeading(`Good ${new Date().getHours()<12?'morning':new Date().getHours()<17?'afternoon':'evening'}, ${state.user.displayName.split(' ')[0]}`,
    `${dateLabel(`${d.date} 00:00:00`)} · Here’s today at a glance.`,can('orders.create')?'<button class="btn btn-primary" data-action="new-order"><span class="plus">+</span> Start an order</button>':'' )}
    <div class="metric-grid">
      <article class="metric-card metric-highlight"><div class="metric-top"><span class="metric-label">Money collected today</span><span class="metric-icon">↗</span></div><div class="metric-value">${money(d.revenue)}</div><div class="metric-foot">Payments received today</div></article>
      <article class="metric-card"><div class="metric-top"><span class="metric-label">Orders today</span><span class="metric-icon">▤</span></div><div class="metric-value">${Number(d.ordersToday).toLocaleString()}</div><div class="metric-foot">All order types</div></article>
      <article class="metric-card"><div class="metric-top"><span class="metric-label">In the kitchen</span><span class="metric-icon">♨</span></div><div class="metric-value">${Number(d.active).toLocaleString()}</div><div class="metric-foot">Orders still in progress</div></article>
      <article class="metric-card"><div class="metric-top"><span class="metric-label">Need payment</span><span class="metric-icon">◉</span></div><div class="metric-value">${Number(d.unpaid).toLocaleString()}</div><div class="metric-foot">Open customer balances</div></article>
    </div>
    <div class="dashboard-grid"><section class="card card-pad"><div class="section-head"><div><h2 class="section-title">Recent orders</h2><p class="section-sub">Latest activity across your restaurant</p></div><button class="btn btn-ghost btn-small" data-view="orders">All orders <span>→</span></button></div>
      ${d.latest.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Customer</th><th>Kitchen</th><th>Payment</th><th>Total</th><th>Balance</th></tr></thead><tbody>${orderRows(d.latest)}</tbody></table></div>`:emptyState('◌','No orders today','Start an order when a customer is ready. Your day’s sales will show here.',can('orders.create')?'<button class="btn btn-primary btn-small" data-action="new-order">Create first order</button>':'')}
      ${can('orders.create')?`<div class="quick-actions"><button class="quick-link" data-action="new-order"><b>＋ New order</b><small>Start a customer order</small></button><button class="quick-link" data-view="customers"><b>♙ Customers</b><small>Find a returning customer</small></button>${can('stock.manage')?'<button class="quick-link" data-view="stock"><b>▧ Stock check</b><small>Update ingredient counts</small></button>':'<button class="quick-link" data-view="orders"><b>▤ Order list</b><small>Track the kitchen queue</small></button>'}</div>`:''}
    </section><aside class="card card-pad"><div class="section-head"><div><h2 class="section-title">A helpful reminder</h2><p class="section-sub">Local business snapshot</p></div><span class="metric-icon">☼</span></div>
      <p style="font:15px/1.55 Georgia,serif;color:#4b6048;margin:16px 0 8px">A good meal brings people together.</p><p class="muted" style="font-size:11px;line-height:1.65;margin:0 0 18px">Your online posts show rice & curry for Rs. 600 with free delivery within the Anuradhapura town area. Update today’s menu and delivery options from Settings.</p>
      <div class="flow-note"><i></i> Data saves on this computer and works offline.</div>
      ${can('stock.manage')?`<div class="section-head" style="margin:18px 0 8px"><h3 class="section-title" style="font-size:13px">Stock check</h3>${d.lowStock?badge('low',`${d.lowStock} low`):badge('paid','up to date')}</div><p class="section-sub">Counts update only when staff record a stock movement.</p><button class="btn btn-secondary btn-small" data-view="stock" style="margin-top:10px">Open stock <span>→</span></button>`:''}
    </aside></div>`;
}
async function renderOrders(){
  const filters=state.orderFilters,orders=await api.ordersList(state.token,{...filters,limit:300});
  const statuses=['all','received','preparing','ready','out_for_delivery','completed','cancelled'];
  const tabs=statuses.map(status=>`<button class="tab ${filters.status===status?'active':''}" data-action="order-filter-status" data-status="${status}">${status==='all'?'All':esc(niceStatus(status))}</button>`).join('');
  return `${pageHeading('Orders','Follow each order from the counter through to handover.',can('orders.create')?'<button class="btn btn-primary" data-action="new-order"><span class="plus">+</span> New order</button>':'')}
    <section class="card card-pad"><div class="toolbar"><div class="toolbar-left"><div class="search-box"><input class="input" id="order-search" type="search" placeholder="Search order, customer or phone" value="${esc(filters.search)}" aria-label="Search orders"></div><input class="input" id="order-date" type="date" value="${esc(filters.date)}" aria-label="Filter by day" style="width:150px"></div><div class="toolbar-right">${can('reports.view')?'<button class="btn btn-secondary btn-small" data-view="reports">View sales report</button>':''}</div></div>
    <div class="tabs" style="margin-bottom:14px;flex-wrap:wrap">${tabs}</div>
    ${orders.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Customer</th><th>Kitchen</th><th>Payment</th><th>Total</th><th>Balance</th></tr></thead><tbody>${orderRows(orders)}</tbody></table></div>`:emptyState('▤',filters.search||filters.date||filters.status!=='all'?'No matching orders':'No orders yet','Try another search or date. New orders will appear here.',can('orders.create')?'<button class="btn btn-primary btn-small" data-action="new-order">Start an order</button>':'')}</section>`;
}
async function renderKitchen(){
  const orders=await api.ordersList(state.token,{limit:500});
  const columns=[{key:'received',label:'New'},{key:'preparing',label:'Preparing'},{key:'ready',label:'Ready'},{key:'out_for_delivery',label:'Handover'}];
  return `${pageHeading('Kitchen queue','Keep the next order easy to spot. Select a ticket for customer and order details.')}
    <div class="flow-note"><i></i> Kitchen staff can move an order to Preparing or Ready. A manager handles payments and delivery status.</div>
    <div class="kanban">${columns.map(col=>{
      const rows=orders.filter(o=>o.status===col.key);
      return `<section class="kanban-col"><div class="kanban-head"><span>${col.label}</span><span class="kanban-count">${rows.length}</span></div>${rows.map(o=>`<article class="ticket" data-action="order-detail" data-id="${esc(o.id)}"><div class="ticket-top"><b>${esc(o.orderNo)}</b><small>${dateLabel(o.createdAt,true)}</small></div><div class="ticket-name">${esc(o.customerName||'Walk-in')} · ${esc(niceStatus(o.orderType))}</div><div class="ticket-items">${esc(o.customerPhone||'')} · ${esc(o.notes||'No special note')}</div><div class="ticket-bottom"><span>${money(o.total)}</span><span>${o.status==='received'?`<button class="btn btn-secondary btn-small" data-action="kitchen-status" data-id="${esc(o.id)}" data-next="preparing">Prepare</button>`:o.status==='preparing'?`<button class="btn btn-primary btn-small" data-action="kitchen-status" data-id="${esc(o.id)}" data-next="ready">Ready</button>`:o.status==='ready'?badge('ready','Ready'):badge('out_for_delivery','Handover')}</span></div></article>`).join('')||`<div class="muted" style="font-size:10px;text-align:center;padding:24px 8px">Nothing here right now.</div>`}</section>`;
    }).join('')}</div>`;
}
async function renderNewOrder(){
  const menu=await api.menuList(state.token,{});
  state.menuCache=menu;
  const items=Object.values(state.cart);const subtotal=items.reduce((sum,x)=>sum+x.price*x.quantity,0);
  const discount=can('menu.manage')?Number(state.orderDraft.discount||0):0;
  const fee=state.orderType==='delivery'&&state.deliveryArea==='other'?Number(state.settings.delivery_fee||0):0;
  const tax=Number(state.settings.tax_percent||0),taxAmount=Math.round(Math.max(0,subtotal-discount+fee)*tax/100),total=Math.max(0,subtotal-discount+fee+taxAmount);
  const categorySet=[...new Set(menu.map(m=>m.category))];
  return `${pageHeading('A new order','Choose the food first. Customer details can be added now or later.', '<button class="btn btn-secondary" data-view="orders">Cancel</button>')}
    <div class="new-order-layout"><section class="card card-pad"><div class="section-head"><div><h2 class="section-title">What are they having?</h2><p class="section-sub">${menu.length} available menu item${menu.length===1?'':'s'}</p></div></div>
      ${menu.length?`<div class="menu-grid">${categorySet.flatMap(category=>menu.filter(x=>x.category===category).map(item=>`<button class="menu-pick" data-action="cart-add" data-id="${esc(item.id)}"><span class="dish-kicker">${esc(item.category)}</span><span class="dish-name">${esc(item.name)}</span>${item.description?`<span class="dish-description">${esc(item.description)}</span>`:''}<span class="dish-bottom"><b>${money(item.price)}</b><span class="dish-add">+</span></span></button>`)).join('')}</div>`:emptyState('✥','No available dishes','Add or turn on a dish in Menu before taking orders.',can('menu.manage')?'<button class="btn btn-secondary btn-small" data-view="menu">Go to Menu</button>':'')}
      ${menu.length?`<div class="flow-note" style="margin-top:15px"><i></i> Dish names and prices are saved on this order, so receipts stay accurate if the menu changes.</div>`:''}
    </section><form class="card card-pad cart-card" id="new-order-form"><div class="section-head"><div><h2 class="section-title">Order details</h2><p class="section-sub">Choose how the customer gets their food.</p></div></div>
      <div class="tabs order-type-tabs" style="margin-bottom:14px">${[['dine_in','Dine in'],['takeaway','Takeaway'],['delivery','Delivery']].map(([val,label])=>`<button type="button" class="tab ${state.orderType===val?'active':''}" data-action="order-type" data-type="${val}">${label}</button>`).join('')}</div>
      <div class="cart-lines">${items.length?items.map(item=>`<div class="cart-line"><div><b>${esc(item.name)}</b><small>${money(item.price)} each · ${money(item.price*item.quantity)}</small></div><div class="qty-ctrl"><button type="button" data-action="cart-qty" data-id="${esc(item.id)}" data-delta="-1" aria-label="Remove one">−</button><span>${item.quantity}</span><button type="button" data-action="cart-qty" data-id="${esc(item.id)}" data-delta="1" aria-label="Add one">+</button></div></div>`).join(''):`<div class="cart-empty">Your order is empty. Add a dish from the menu.</div>`}</div>
      <div class="order-form-fields"><div class="field"><label for="order-customer">Customer name</label><input class="input" id="order-customer" name="customerName" maxlength="90" value="${esc(state.orderDraft.customerName||'')}" placeholder="Walk-in customer"></div><div class="field"><label for="order-phone">Phone</label><input class="input" id="order-phone" name="customerPhone" maxlength="30" value="${esc(state.orderDraft.customerPhone||'')}" placeholder="07X XXX XXXX"></div><div class="field span-2"><label for="order-email">Email for digital receipt <span class="muted">(optional)</span></label><input class="input" id="order-email" name="customerEmail" type="email" maxlength="120" value="${esc(state.orderDraft.customerEmail||'')}" placeholder="name@example.com"></div>
        ${state.orderType==='delivery'?`<div class="field span-2"><label for="order-address">Delivery address</label><input class="input" id="order-address" name="address" value="${esc(state.orderDraft.address||'')}" required maxlength="250" placeholder="House, street or landmark"></div><div class="field span-2"><label for="delivery-area">Delivery location</label><select class="select" id="delivery-area"><option value="town" ${state.deliveryArea==='town'?'selected':''}>Anuradhapura town area · Free delivery</option><option value="other" ${state.deliveryArea==='other'?'selected':''}>Outside town area · ${money(state.settings.delivery_fee||0)} delivery fee</option></select></div>`:''}
        <div class="field span-2"><label for="order-note">Kitchen note <span class="muted">(optional)</span></label><input class="input" id="order-note" name="notes" maxlength="300" value="${esc(state.orderDraft.notes||'')}" placeholder="Spice level, allergy note, packing request…"></div>
        ${can('menu.manage')?`<div class="field span-2"><label for="discount-input">Discount (Rs.)</label><input class="input" id="discount-input" name="discount" type="number" min="0" step="1" value="${esc(state.orderDraft.discount||0)}"></div>`:''}
        <div class="field"><label for="paid-now">Paid now (Rs.)</label><input class="input" id="paid-now" name="paidNow" type="number" min="0" step="1" value="${esc(state.orderDraft.paidNow||0)}"></div><div class="field"><label for="payment-method">Payment method</label><select class="select" id="payment-method" name="paymentMethod"><option value="cash" ${!state.orderDraft.paymentMethod||state.orderDraft.paymentMethod==='cash'?'selected':''}>Cash</option><option value="card" ${state.orderDraft.paymentMethod==='card'?'selected':''}>Card</option><option value="bank" ${state.orderDraft.paymentMethod==='bank'?'selected':''}>Bank transfer</option><option value="online" ${state.orderDraft.paymentMethod==='online'?'selected':''}>Online</option></select></div>
      </div>
      <div class="cart-total-row"><span>Food</span><b>${money(subtotal)}</b></div><div class="cart-total-row" id="discount-line" ${discount?'':'hidden'}><span>Discount</span><b>− ${money(discount)}</b></div><div class="cart-total-row" id="delivery-line" ${fee?'':'hidden'}><span>Delivery</span><b>${money(fee)}</b></div><div class="cart-total-row" id="tax-line" ${taxAmount?'':'hidden'}><span>Tax (${tax}%)</span><b>${money(taxAmount)}</b></div>
      <div class="cart-total-row grand"><span>Total</span><b id="order-total-preview">${money(total)}</b></div><button class="btn btn-primary" type="submit" style="width:100%;margin-top:12px" ${items.length?'':'disabled'}>Save order <span>→</span></button>
    </form></div>`;
}
async function renderMenu(){
  const items=await api.menuManageList(state.token,{search:state.menuSearch});
  const formAction='<button class="btn btn-primary" data-action="menu-add"><span class="plus">+</span> Add dish</button>';
  return `${pageHeading('Menu','Keep dish names, categories and prices ready for the counter.',formAction)}<section class="card card-pad"><div class="toolbar"><div class="toolbar-left"><div class="search-box"><input class="input" type="search" id="menu-search" placeholder="Search dishes" value="${esc(state.menuSearch)}"></div></div><span class="muted" style="font-size:10px">Prices in Sri Lankan rupees</span></div>
    ${items.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Dish</th><th>Category</th><th>Price</th><th>Availability</th><th></th></tr></thead><tbody>${items.map(m=>`<tr><td><span class="table-primary">${esc(m.name)}</span><span class="table-secondary">${esc(m.description||'No description')}</span></td><td>${esc(m.category)}</td><td class="price">${money(m.price)}</td><td>${badge(m.available?'available':'unavailable',m.available?'Available':'Hidden')}</td><td style="white-space:nowrap"><button class="btn btn-ghost btn-small" data-action="menu-edit" data-id="${esc(m.id)}">Edit</button>${m.available?`<button class="btn btn-ghost btn-small" data-action="menu-archive" data-id="${esc(m.id)}">Hide</button>`:`<button class="btn btn-ghost btn-small" data-action="menu-enable" data-id="${esc(m.id)}">Show</button>`}</td></tr>`).join('')}</tbody></table></div>`:emptyState('✥','No menu dishes found','Add the restaurant’s current food and price here.',formAction)}</section>
    <div class="permission-note">New orders keep a copy of each dish name and price at the time it is sold. Updating a price will only affect future orders.</div>`;
}
async function renderCustomers(){
  const customers=await api.customersList(state.token,state.customerSearch);
  return `${pageHeading('Customers','A simple, searchable record of returning customers and their order history.','<button class="btn btn-primary" data-action="customer-add"><span class="plus">+</span> Add customer</button>')}
    <section class="card card-pad"><div class="toolbar"><div class="toolbar-left"><div class="search-box"><input class="input" id="customer-search" type="search" value="${esc(state.customerSearch)}" placeholder="Search by name, phone or email"></div></div><span class="muted" style="font-size:10px">${customers.length} shown</span></div>
      ${customers.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Customer</th><th>Phone</th><th>Email</th><th>Orders</th><th></th></tr></thead><tbody>${customers.map(c=>`<tr><td><span class="table-primary">${esc(c.name)}</span><span class="table-secondary">${esc(c.address||'No saved address')}</span></td><td>${esc(c.phone||'—')}</td><td>${esc(c.email||'—')}</td><td>${c.orderCount}</td><td style="white-space:nowrap"><button class="btn btn-ghost btn-small" data-action="customer-history" data-id="${esc(c.id)}">History</button><button class="btn btn-ghost btn-small" data-action="customer-edit" data-id="${esc(c.id)}">Edit</button><button class="btn btn-ghost btn-small" data-action="customer-archive" data-id="${esc(c.id)}">Archive</button></td></tr>`).join('')}</tbody></table></div>`:emptyState('♙','No customers here yet','Customer details added to orders are saved here for next time.','<button class="btn btn-secondary btn-small" data-action="customer-add">Add a customer</button>')}</section>`;
}
async function renderStock(){
  const rows=await api.stockList(state.token,state.stockSearch);
  const lowCount=rows.filter(x=>x.low).length;
  return `${pageHeading('Stock','Record ingredient and packaging counts when stock comes in or is used.','<button class="btn btn-primary" data-action="stock-add"><span class="plus">+</span> Add item</button>')}
    <div class="metric-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));max-width:490px"><article class="metric-card"><div class="metric-top"><span class="metric-label">Tracked items</span><span class="metric-icon">▧</span></div><div class="metric-value">${rows.length}</div><div class="metric-foot">Manual counts in your chosen unit</div></article><article class="metric-card ${lowCount?'metric-highlight':''}"><div class="metric-top"><span class="metric-label">At reorder point</span><span class="metric-icon">!</span></div><div class="metric-value">${lowCount}</div><div class="metric-foot">Items at or below their reminder level</div></article></div>
    <section class="card card-pad"><div class="toolbar"><div class="toolbar-left"><div class="search-box"><input class="input" id="stock-search" type="search" placeholder="Find stock item" value="${esc(state.stockSearch)}"></div></div><button class="btn btn-secondary btn-small" data-action="stock-history">Stock movement history</button></div>
      ${rows.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Item</th><th>On hand</th><th>Reorder reminder</th><th>Updated</th><th></th></tr></thead><tbody>${rows.map(i=>`<tr><td><span class="table-primary">${esc(i.name)}</span><span class="table-secondary">${esc(i.unit)}</span></td><td class="stock-number ${i.low?'low':''}">${Number(i.quantity).toLocaleString()} ${esc(i.unit)} ${i.low?badge('low','Low'):''}</td><td>${Number(i.reorderLevel).toLocaleString()} ${esc(i.unit)}</td><td>${dateLabel(i.updatedAt,true)}</td><td style="white-space:nowrap"><button class="btn btn-secondary btn-small" data-action="stock-adjust" data-id="${esc(i.id)}">Adjust</button><button class="btn btn-ghost btn-small" data-action="stock-edit" data-id="${esc(i.id)}">Edit</button><button class="btn btn-ghost btn-small" data-action="stock-delete" data-id="${esc(i.id)}">Remove</button></td></tr>`).join('')}</tbody></table></div>`:emptyState('▧','Nothing tracked yet','Add the ingredients or packaging your team wants to count.','<button class="btn btn-secondary btn-small" data-action="stock-add">Add a stock item</button>')}
    </section><div class="permission-note">Counts are manual because recipe quantities have not been provided. Menu sales will not automatically consume ingredient stock.</div>`;
}
async function renderReports(){
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),range=state.reportRange.from?state.reportRange:{from:today,to:today};
  let report;try{report=await api.reportGet(state.token,range);}catch(error){return `${pageHeading('Reports','Choose a day or period to understand sales and payments.')}<div class="alert error">${esc(error.message)}</div>`;}
  return `${pageHeading('Reports','See what sold and which payments were received.')}
    <section class="card card-pad"><form id="report-form" class="toolbar"><div class="toolbar-left"><div class="field"><label for="report-from">From</label><input class="input" id="report-from" name="from" type="date" value="${esc(range.from)}"></div><div class="field"><label for="report-to">To</label><input class="input" id="report-to" name="to" type="date" value="${esc(range.to)}"></div></div><div class="toolbar-right"><button class="btn btn-secondary" type="submit">Apply dates</button><button class="btn btn-primary" type="button" data-action="report-export">Export CSV</button></div></form>
    <div class="report-summary"><div class="report-chip"><span>Order sales</span><b>${money(report.sales)}</b></div><div class="report-chip"><span>Money collected</span><b>${money(report.paid)}</b></div><div class="report-chip"><span>Outstanding</span><b>${money(report.balance)}</b></div><div class="report-chip"><span>Orders</span><b>${report.orderCount}</b></div></div>
    <div class="two-column"><div><div class="section-head"><h3 class="section-title">Popular dishes</h3></div>${report.dishes.length?`<table class="data-table"><thead><tr><th>Dish</th><th>Qty</th><th>Sales</th></tr></thead><tbody>${report.dishes.map(x=>`<tr><td>${esc(x.name)}</td><td>${Number(x.quantity)}</td><td class="price">${money(x.total)}</td></tr>`).join('')}</tbody></table>`:emptyState('✥','No dishes sold in this period','Try another date range.')}</div>
    <div><div class="section-head"><h3 class="section-title">Payments by method</h3></div>${report.methods.length?`<table class="data-table"><thead><tr><th>Method</th><th>Received</th></tr></thead><tbody>${report.methods.map(x=>`<tr><td style="text-transform:capitalize">${esc(x.method)}</td><td class="price">${money(x.total)}</td></tr>`).join('')}</tbody></table>`:emptyState('◉','No payments recorded','Record a payment from an order to see it here.')}</div></div>
    <div class="section-head" style="margin-top:25px"><div><h3 class="section-title">Orders in this period</h3><p class="section-sub">Open an order to print a receipt or add a payment.</p></div></div>
    ${report.orders.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Total</th><th>Paid</th><th>Balance</th></tr></thead><tbody>${report.orders.map(o=>`<tr data-action="order-detail" data-id="${esc(o.id)}"><td>${esc(o.orderNo)}<span class="table-secondary">${dateLabel(o.createdAt,true)}</span></td><td>${esc(o.customerName||'Walk-in')}</td><td>${badge(o.status)}</td><td class="price">${money(o.total)}</td><td>${money(o.paid)}</td><td>${money(o.balance)}</td></tr>`).join('')}</tbody></table></div>`:emptyState('▥','No orders in this period','Select a date range that includes orders.')}</section>`;
}
async function renderSettings(){
  const s=await api.settingsGet(state.token);state.settings=s;
  const tabs=[['restaurant','♧','Restaurant'],['team','♙','Team'],['access','⌘','Access'],['email','✉','Email'],['data','▧','Data & updates'],['activity','◷','Activity log']];
  let panel='';
  if(state.settingsTab==='restaurant')panel=`<h2>Restaurant details</h2><p>The name and contact details appear on receipts.</p><form id="restaurant-settings-form"><div class="form-grid">
      <div class="field span-2"><label for="business-name">Business name</label><input class="input" id="business-name" name="business_name" required maxlength="120" value="${esc(s.business_name)}"></div>
      <div class="field"><label for="business-phone">Phone / WhatsApp</label><input class="input" id="business-phone" name="phone" maxlength="40" value="${esc(s.phone)}"></div>
      <div class="field"><label for="business-location">Town / location</label><input class="input" id="business-location" name="location" maxlength="120" value="${esc(s.location)}"></div>
      <div class="field span-2"><label for="delivery-area-name">Free delivery area</label><input class="input" id="delivery-area-name" name="delivery_area" maxlength="120" value="${esc(s.delivery_area)}"></div>
      <div class="field"><label for="delivery-fee">Fee outside area (Rs.)</label><input class="input" id="delivery-fee" name="delivery_fee" type="number" min="0" step="1" value="${esc(s.delivery_fee)}"><span class="field-hint">Inside the free delivery area remains Rs. 0.</span></div>
      <div class="field"><label for="tax-rate">Tax rate (%)</label><input class="input" id="tax-rate" name="tax_percent" type="number" min="0" max="100" step="0.01" value="${esc(s.tax_percent)}"><span class="field-hint">Tax defaults to 0%. Confirm any applicable rate with your accountant.</span></div>
      <div class="field span-2"><label for="receipt-footer">Receipt footer message</label><input class="input" id="receipt-footer" name="receipt_footer" maxlength="180" value="${esc(s.receipt_footer)}"></div>
    </div><div class="form-footer"><button class="btn btn-primary" type="submit">Save restaurant details</button></div></form>`;
  else if(state.settingsTab==='team'){
    const staff=await api.staffList(state.token);
    panel=`<div class="section-head"><div><h2>Staff accounts</h2><p class="section-sub">Each person signs in with their own account and role.</p></div><button class="btn btn-primary btn-small" data-action="staff-add">Add staff account</button></div>
      <div class="staff-list">${staff.map(person=>`<div class="staff-row"><span class="avatar">${esc(initials(person.displayName))}</span><span class="staff-meta"><b>${esc(person.displayName)} ${person.active?'':badge('unavailable','Disabled')}</b><small>${esc(person.username)} · ${esc(roleLabel(person.role))} · Since ${dateLabel(person.createdAt)}</small></span>${person.role!=='owner'?`<button class="btn btn-${person.active?'secondary':'primary'} btn-small" data-action="staff-toggle" data-id="${esc(person.id)}" data-active="${person.active?'false':'true'}">${person.active?'Disable':'Enable'}</button>`:badge('available','Owner')}</div>`).join('')}</div>
      <div class="permission-note"><b>Owner</b> and <b>Developer</b> both have full access to users, settings, refunds, and backups.  <b>Manager</b> manages orders, menu, customers, stock and reports. <b>Cashier</b> takes orders, records payments and manages customer details. <b>Kitchen</b> sees the queue and updates preparation status. Permissions are enforced when each action is saved.</div>`;
  }else if(state.settingsTab==='access'){
    const access=await api.rolePermissions(state.token),roleNames={manager:'Manager',cashier:'Cashier',kitchen:'Kitchen'};
    panel=`<h2>Role permissions</h2><p>Choose what managers, cashiers and kitchen staff can do. Owner and Developer accounts always keep full access.</p>
      <form id="permissions-form"><div class="table-wrap"><table class="data-table"><thead><tr><th>Permission</th>${access.roles.map(role=>`<th>${esc(roleNames[role]||role)}</th>`).join('')}</tr></thead><tbody>
      ${access.permissions.map(permission=>`<tr><td><span class="table-primary">${esc(permission.label)}</span></td>${access.roles.map(role=>`<td><input type="checkbox" aria-label="${esc(roleNames[role])}: ${esc(permission.label)}" data-role="${esc(role)}" data-permission="${esc(permission.key)}" ${access.grants[role].includes(permission.key)?'checked':''}></td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <div class="permission-note">Permission changes are checked in the main process whenever a staff action is requested. Owner and Developer accounts always keep full access.</div>
      <div class="form-footer"><button class="btn btn-primary" type="submit">Save role permissions</button></div></form>`;
  }else if(state.settingsTab==='email'){
    const logs=await api.emailLog(state.token);
    panel=`<h2>Email receipts</h2><p>Configure an SMTP provider. The password is encrypted by Windows and never shown again after saving.</p>
      <form id="smtp-form"><div class="form-grid"><div class="field span-2"><label for="smtp-host">SMTP server</label><input class="input" id="smtp-host" name="smtp_host" value="${esc(s.smtp_host)}" placeholder="smtp.example.com"></div>
      <div class="field"><label for="smtp-port">Port</label><input class="input" id="smtp-port" name="smtp_port" type="number" min="1" max="65535" value="${esc(s.smtp_port||'587')}"></div>
      <div class="field"><label for="smtp-username">SMTP username</label><input class="input" id="smtp-username" name="smtp_user" value="${esc(s.smtp_user)}" autocomplete="username"></div>
      <div class="field span-2"><label for="smtp-from">Sender email address</label><input class="input" id="smtp-from" name="smtp_from" type="email" value="${esc(s.smtp_from)}" placeholder="receipts@restaurant.lk"></div>
      <div class="field span-2"><label for="smtp-password">SMTP password or app password</label><input class="input" id="smtp-password" name="smtp_password" type="password" autocomplete="new-password" placeholder="${s.smtp_host?'Saved securely · leave blank to keep it':'Enter your SMTP password'}"></div>
      <label class="check-field span-2"><input name="smtp_secure" type="checkbox" ${s.smtp_secure==='true'?'checked':''}> Connect using TLS immediately (for providers that require it, commonly port 465)</label>
      </div><div class="form-footer" style="justify-content:space-between"><button class="btn btn-secondary" type="button" data-action="email-test">Test connection</button><button class="btn btn-primary" type="submit">Save email settings</button></div></form>
      <div class="section-head" style="margin-top:25px"><div><h3 class="section-title">Receipt delivery log</h3><p class="section-sub">A message appears as sent only after the provider accepts the recipient.</p></div></div>
      ${logs.length?`<div class="staff-list">${logs.slice(0,12).map(log=>`<div class="log-row"><span class="metric-icon">✉</span><span class="staff-meta"><b>${esc(log.orderNo)} → ${esc(log.recipient||'No recipient')} ${badge(log.status)}</b><small>${dateLabel(log.createdAt,true)} · ${esc(log.message)}</small></span></div>`).join('')}</div>`:emptyState('✉','No receipts emailed','Successful and failed send attempts will be recorded here.')}`;
  }else if(state.settingsTab==='data'){
    const backups=await api.backupList(state.token);
    const update=state.lastUpdate;
    panel=`<h2>Backups</h2><p>A local backup is created daily. Restore replaces the current restaurant data, so make a current backup first.</p>
      <div class="alert info">Automatic backups are unencrypted SQLite files stored under this Windows account. A portable export can contain personal and sales records; store it securely.</div>
      <div class="heading-actions" style="margin-bottom:12px"><button class="btn btn-secondary btn-small" data-action="backup-create">Create local backup now</button><button class="btn btn-secondary btn-small" data-action="backup-export">Export portable backup</button><button class="btn btn-danger btn-small" data-action="backup-restore">Restore from file…</button></div>
      ${backups.length?`<div class="staff-list">${backups.map(b=>`<div class="backup-row"><span class="backup-icon">▧</span><span class="backup-meta"><b>${esc(b.name)}</b><small>${dateLabel(b.modified,true)} · ${(b.size/1024/1024).toFixed(2)} MB · unencrypted</small></span>${b.name.includes('pre-restore')?badge('low','Before restore'):''}</div>`).join('')}</div>`:emptyState('▧','No saved backups yet','The first scheduled backup is made when the app opens.')}
      <div class="form-section" style="margin-top:23px"><h3>Automatic backup retention</h3><form id="retention-form" class="toolbar"><div class="field"><label for="backup-retention">Keep local backups for</label><select class="select" id="backup-retention" name="backup_retention" style="width:160px">${[7,14,30,60,90,180,365].map(days=>`<option value="${days}" ${Number(s.backup_retention)===days?'selected':''}>${days} days</option>`).join('')}</select></div><button class="btn btn-secondary btn-small" type="submit">Save retention</button></form></div>
      <div class="form-section" style="margin-top:23px"><h3>In-app updates</h3><p class="field-hint" style="margin:0 0 10px">Use a public HTTPS update folder. A person publishing a release must also produce latest.yml, the Windows setup file and its matching .blockmap file.</p><form id="update-feed-form"><div class="field"><label for="update-feed">HTTPS update feed URL</label><input class="input" id="update-feed" name="update_feed" value="${esc(s.update_feed)}" placeholder="https://example.com/releases/windows/"><span class="field-hint">Must use HTTPS and cannot contain a username or password. Update checks run after the app is packaged.</span></div><div class="form-footer" style="justify-content:space-between"><button class="btn btn-secondary btn-small" type="button" data-action="update-check">Check for updates</button><button class="btn btn-primary btn-small" type="submit">Save update feed</button></div></form>
        <div class="update-status ${esc(update.state)}" id="update-status">${esc(update.message)}${update.percent!=null?` · ${update.percent}%`:''}</div>
        ${update.state==='available'?'<button class="btn btn-secondary btn-small" data-action="update-download" style="margin-top:8px">Download update</button>':''}${update.state==='downloaded'?'<button class="btn btn-primary btn-small" data-action="update-install" style="margin-top:8px">Install and restart</button>':''}
      </div>`;
  }else{
    const [audit,logs]=await Promise.all([api.auditList(state.token),api.emailLog(state.token)]);
    panel=`<h2>Recent activity</h2><p>Changes to orders, staff accounts, receipts and stock are recorded on this computer.</p>${audit.length?`<div class="staff-list">${audit.slice(0,80).map(item=>`<div class="log-row"><span class="metric-icon">◷</span><span class="staff-meta"><b>${esc(item.staff)} · ${esc(item.action.replaceAll('_',' '))} ${esc(item.entity)}${item.details?` · ${esc(item.details)}`:''}</b><small>${dateLabel(item.createdAt,true)}</small></span></div>`).join('')}</div>`:emptyState('◷','No activity yet','Actions will be recorded after you start using the app.')}`;
    void logs;
  }
  return `${pageHeading('Business settings','Restaurant details, accounts, backups and receipt delivery.')}
    <div class="settings-layout"><nav class="card card-pad settings-nav" aria-label="Settings sections">${tabs.map(([id,icon,label])=>`<button class="settings-tab ${state.settingsTab===id?'active':''}" data-action="settings-tab" data-tab="${id}"><span>${icon}</span>${esc(label)}</button>`).join('')}</nav>
    <section class="card settings-content">${panel}</section></div>`;
}

function closeModal(){ $('#modal-host').replaceChildren(); }
function openFormModal(title,subtitle,body,submitText,onSubmit,wide=false){
  $('#modal-host').innerHTML=`<div class="modal-backdrop" data-close-backdrop><section class="modal ${wide?'modal-wide':''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <header class="modal-header"><div><h2>${esc(title)}</h2>${subtitle?`<p>${esc(subtitle)}</p>`:''}</div><button type="button" class="modal-close" data-close aria-label="Close">×</button></header>
    <form class="modal-body" id="modal-form">${body}<div class="alert error" id="modal-error" hidden></div><div class="form-footer"><button type="button" class="btn btn-secondary" data-close>Cancel</button><button type="submit" class="btn btn-primary" id="modal-submit">${esc(submitText)}</button></div></form></section></div>`;
  const form=$('#modal-form');form.addEventListener('submit',async event=>{
    event.preventDefault();const error=$('#modal-error'),submit=$('#modal-submit');error.hidden=true;submit.disabled=true;submit.textContent='Saving…';
    const data=Object.fromEntries(new FormData(form).entries());
    for(const check of form.querySelectorAll('input[type=checkbox][name]'))data[check.name]=check.checked;
    try{await onSubmit(data,form);closeModal();}catch(err){error.textContent=err.message;error.hidden=false;submit.disabled=false;submit.textContent=submitText;}
  });
  $('#modal-host').querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',closeModal));
  $('#modal-host').querySelector('.modal-backdrop').addEventListener('click',event=>{if(event.target.hasAttribute('data-close-backdrop'))closeModal();});
  setTimeout(()=>form.querySelector('input:not([type=hidden]),select,textarea')?.focus(),30);
}
function openInfoModal(title,subtitle,content,actions='',wide=false){
  $('#modal-host').innerHTML=`<div class="modal-backdrop" data-close-backdrop><section class="modal ${wide?'modal-wide':''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <header class="modal-header"><div><h2>${esc(title)}</h2>${subtitle?`<p>${esc(subtitle)}</p>`:''}</div><button type="button" class="modal-close" data-close aria-label="Close">×</button></header>
    <div class="modal-body">${content}${actions?`<div class="modal-actions">${actions}</div>`:''}</div></section></div>`;
  $('#modal-host').querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',closeModal));
  $('#modal-host').querySelector('.modal-backdrop').addEventListener('click',event=>{if(event.target.hasAttribute('data-close-backdrop'))closeModal();});
}
function confirmation(title,description,confirmLabel,onConfirm,danger=false){
  openInfoModal(title,'',`<p style="font-size:12px;line-height:1.6;color:#666f63;margin:0">${esc(description)}</p>`,
    `<button class="btn btn-secondary" data-close>Keep it</button><span class="spacer"></span><button class="btn ${danger?'btn-danger':'btn-primary'}" id="confirm-action">${esc(confirmLabel)}</button>`);
  $('#confirm-action')?.addEventListener('click',async event=>{event.currentTarget.disabled=true;try{await onConfirm();closeModal();}catch(error){showToast(error.message,'',true);event.currentTarget.disabled=false;}});
}
function captureOrderDraft(){
  const form=$('#new-order-form');if(!form)return;
  const data=Object.fromEntries(new FormData(form).entries());
  state.orderDraft={...state.orderDraft,...data};
  const area=$('#delivery-area');if(area)state.deliveryArea=area.value;
}
function updateOrderTotalPreview(){
  const items=Object.values(state.cart),subtotal=items.reduce((sum,x)=>sum+x.price*x.quantity,0);
  const discount=can('menu.manage')?Number($('#discount-input')?.value||0):0;
  const fee=state.orderType==='delivery'&&$('#delivery-area')?.value==='other'?Number(state.settings.delivery_fee||0):0;
  const tax=Number(state.settings.tax_percent||0),taxAmount=Math.round(Math.max(0,subtotal-discount+fee)*tax/100),total=Math.max(0,subtotal-discount+fee+taxAmount);
  $('#order-total-preview')?.replaceChildren(document.createTextNode(money(total)));
  const rows=[['discount-line',discount?`− ${money(discount)}`:null],['delivery-line',fee?money(fee):null],['tax-line',taxAmount?money(taxAmount):null]];
  for(const [id,value] of rows){const row=document.getElementById(id);if(!row)continue;row.hidden=!value;if(value)row.lastElementChild.textContent=value;}
}
async function showOrderDetails(id){
  const o=await api.orderGet(state.token,id);
  const items=`<table class="data-table"><thead><tr><th>Dish</th><th>Qty</th><th>Each</th><th>Total</th></tr></thead><tbody>${o.items.map(item=>`<tr><td class="table-primary">${esc(item.name)}</td><td>${item.quantity}</td><td>${money(item.unitPrice)}</td><td class="price">${money(item.lineTotal)}</td></tr>`).join('')}</tbody></table>`;
  const payments=o.payments.length?`<div class="section-head" style="margin-top:17px"><h3 class="section-title" style="font-size:13px">Payments</h3></div><div class="staff-list">${o.payments.map(p=>`<div class="staff-row"><span class="staff-meta"><b>${esc(p.kind==='refund'?'Refund':'Payment')} · ${money(p.amount)} · ${esc(p.method)}</b><small>${dateLabel(p.createdAt,true)}${p.note?` · ${esc(p.note)}`:''}</small></span></div>`).join('')}</div>`:`<p class="field-hint" style="margin-top:13px">No payments recorded yet.</p>`;
  const totalLines=`<div class="report-summary" style="grid-template-columns:repeat(3,1fr)"><div class="report-chip"><span>Total</span><b>${money(o.total)}</b></div><div class="report-chip"><span>Paid</span><b>${money(o.paid)}</b></div><div class="report-chip"><span>Balance</span><b>${money(o.balance)}</b></div></div>`;
  const statusControl=(can('orders.update')||state.user.role==='kitchen')&&o.status!=='cancelled'?`<div class="field"><label for="status-change">Change kitchen status</label><div style="display:flex;gap:8px"><select class="select" id="status-change"><option value="received" ${o.status==='received'?'selected':''}>Received</option><option value="preparing" ${o.status==='preparing'?'selected':''}>Preparing</option><option value="ready" ${o.status==='ready'?'selected':''}>Ready</option>${state.user.role!=='kitchen'?`<option value="out_for_delivery" ${o.status==='out_for_delivery'?'selected':''}>Out for delivery</option><option value="completed" ${o.status==='completed'?'selected':''}>Completed</option>`:''}</select><button type="button" class="btn btn-secondary btn-small" data-action="order-status-save" data-id="${esc(o.id)}">Update</button></div></div>`:'';
  const details=`<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:15px"><span>${badge(o.status)}</span><span class="muted" style="font-size:10px">${dateLabel(o.createdAt,true)} · ${esc(o.orderType.replaceAll('_',' '))}</span></div>
    <div class="two-column" style="font-size:11px;margin-bottom:15px"><div><b>${esc(o.customerName||'Walk-in')}</b><div class="muted" style="margin-top:4px">${esc(o.customerPhone||'No phone')}${o.customerEmail?` · ${esc(o.customerEmail)}`:''}</div></div><div><b>${esc(o.deliveryArea||'')}</b><div class="muted" style="margin-top:4px">${esc(o.address||'Counter order')}</div></div></div>
    ${items}<div class="cart-total-row" style="margin-top:10px"><span>Food</span><b>${money(o.subtotal)}</b></div>${o.discount?`<div class="cart-total-row"><span>Discount</span><b>− ${money(o.discount)}</b></div>`:''}${o.deliveryFee?`<div class="cart-total-row"><span>Delivery</span><b>${money(o.deliveryFee)}</b></div>`:''}${o.taxAmount?`<div class="cart-total-row"><span>Tax</span><b>${money(o.taxAmount)}</b></div>`:''}<div class="cart-total-row grand"><span>Total</span><b>${money(o.total)}</b></div>${totalLines}
    ${o.notes?`<div class="alert info">Kitchen note: ${esc(o.notes)}</div>`:''}${o.cancelledReason?`<div class="alert error">Cancelled: ${esc(o.cancelledReason)}</div>`:''}${payments}${statusControl?`<div style="margin-top:14px">${statusControl}</div>`:''}`;
  let actions=`<button class="btn btn-secondary btn-small" data-action="receipt-save" data-id="${esc(o.id)}">Save PDF</button>`;
  if(o.customerEmail)actions+=`<button class="btn btn-secondary btn-small" data-action="email-receipt" data-id="${esc(o.id)}">Email receipt</button>`;
  if(can('orders.update')&&o.balance>0&&o.status!=='cancelled')actions+=`<button class="btn btn-primary btn-small" data-action="payment-add" data-id="${esc(o.id)}">Add payment</button>`;
  if(isFullAccessRole(state.user.role)&&o.paid>0)actions+=`<button class="btn btn-ghost btn-small" data-action="payment-refund" data-id="${esc(o.id)}">Refund</button>`;
  if(isFullAccessRole(state.user.role)&&!['cancelled','completed'].includes(o.status))actions+=`<button class="btn btn-danger btn-small" data-action="order-cancel" data-id="${esc(o.id)}">Cancel order</button>`;
  actions+=`<span class="spacer"></span><button class="btn btn-secondary btn-small" data-close>Close</button>`;
  openInfoModal(`Order ${o.orderNo}`,`${o.customerName||'Walk-in'} · ${dateLabel(o.createdAt,true)}`,details,actions,true);
}
function addCustomerModal(existing=null){
  const c=existing||{};
  openFormModal(existing?'Edit customer':'Add customer','Customer order history is kept when a customer is archived.',
    `${existing?`<input type="hidden" name="id" value="${esc(c.id)}">`:''}<div class="form-grid"><div class="field span-2"><label for="customer-name-form">Customer name</label><input class="input" id="customer-name-form" name="name" required maxlength="90" value="${esc(c.name||'')}"></div>
      <div class="field"><label for="customer-phone-form">Phone</label><input class="input" id="customer-phone-form" name="phone" maxlength="30" value="${esc(c.phone||'')}"></div><div class="field"><label for="customer-email-form">Email</label><input class="input" id="customer-email-form" name="email" type="email" maxlength="120" value="${esc(c.email||'')}"></div>
      <div class="field span-2"><label for="customer-address-form">Address</label><input class="input" id="customer-address-form" name="address" maxlength="250" value="${esc(c.address||'')}"></div><div class="field span-2"><label for="customer-note-form">Note</label><textarea class="textarea" id="customer-note-form" name="note" maxlength="300">${esc(c.note||'')}</textarea></div></div>`,
    existing?'Save changes':'Add customer',async data=>{await api.customerSave(state.token,data);showToast(existing?'Customer updated':'Customer saved');await renderView();});
}
function addMenuModal(existing=null){
  const m=existing||{};
  openFormModal(existing?'Edit menu item':'Add a dish','Changes to the current price apply to future orders only.',
    `${existing?`<input type="hidden" name="id" value="${esc(m.id)}">`:''}<div class="form-grid"><div class="field span-2"><label for="menu-name-form">Dish name</label><input class="input" id="menu-name-form" name="name" required maxlength="90" value="${esc(m.name||'')}"></div>
      <div class="field"><label for="menu-category-form">Category</label><input class="input" id="menu-category-form" name="category" required maxlength="40" value="${esc(m.category||'Meals')}" placeholder="Meals, drinks…"></div><div class="field"><label for="menu-price-form">Price (Rs.)</label><input class="input" id="menu-price-form" name="price" required type="number" min="0" step="1" value="${esc(m.price??'')}"></div>
      <div class="field span-2"><label for="menu-desc-form">Description</label><textarea class="textarea" id="menu-desc-form" name="description" maxlength="250" placeholder="Short description for staff">${esc(m.description||'')}</textarea></div><div class="field span-2"><label for="menu-available-form">Availability</label><select class="select" id="menu-available-form" name="available"><option value="true" ${!existing||m.available?'selected':''}>Available for orders</option><option value="false" ${existing&&!m.available?'selected':''}>Hidden from new orders</option></select></div></div>`,
    existing?'Save changes':'Add to menu',async data=>{data.available=data.available==='true';await api.menuSave(state.token,data);showToast(existing?'Menu item updated':'Dish added to menu');await renderView();});
}
function addStockModal(existing=null){
  const item=existing||{};
  openFormModal(existing?'Edit stock item':'Track an item','Counts use the units you choose (kg, packets, bottles, and so on).',
    `${existing?`<input type="hidden" name="id" value="${esc(item.id)}">`:''}<div class="form-grid"><div class="field span-2"><label for="stock-name-form">Item name</label><input class="input" id="stock-name-form" name="name" required maxlength="90" value="${esc(item.name||'')}"></div><div class="field"><label for="stock-unit-form">Unit</label><input class="input" id="stock-unit-form" name="unit" required maxlength="24" value="${esc(item.unit||'kg')}" placeholder="kg, packets, bottles"></div>
      ${existing?'':`<div class="field"><label for="stock-quantity-form">Opening quantity</label><input class="input" id="stock-quantity-form" name="quantity" required type="number" min="0" step="0.01" value="0"></div>`}<div class="field span-2"><label for="stock-reorder-form">Low-stock reminder at</label><input class="input" id="stock-reorder-form" name="reorderLevel" type="number" min="0" step="0.01" value="${esc(item.reorderLevel??0)}"></div></div>`,
    existing?'Save item':'Start tracking',async data=>{await api.stockSave(state.token,data);showToast(existing?'Stock item updated':'Stock item added');await renderView();},false);
}
function adjustmentModal(item){
  openFormModal(`Adjust ${item.name}`,`Current count: ${Number(item.quantity).toLocaleString()} ${item.unit}`,
    `<div class="form-grid"><div class="field"><label for="stock-direction-form">Movement</label><select class="select" id="stock-direction-form" name="direction"><option value="in">Stock received (+)</option><option value="out">Stock used or lost (−)</option><option value="set">Set actual count</option></select></div><div class="field"><label for="stock-adjust-qty">Quantity (${esc(item.unit)})</label><input class="input" id="stock-adjust-qty" name="quantity" type="number" min="0.01" step="0.01" required></div><div class="field span-2"><label for="stock-reason">Reason</label><input class="input" id="stock-reason" name="reason" maxlength="140" required placeholder="New delivery, kitchen use, spoilage…"></div></div>`,
    'Save adjustment',async data=>{await api.stockAdjust(state.token,item.id,data);showToast('Stock count updated');await renderView();});
}
function addStaffModal(){
  openFormModal('Add staff account','Give this person their own sign-in name and a role.',
    `<div class="form-grid"><div class="field span-2"><label for="staff-name-form">Name</label><input class="input" id="staff-name-form" name="displayName" maxlength="80" required></div>
      <div class="field"><label for="staff-user-form">Username</label><input class="input" id="staff-user-form" name="username" minlength="3" maxlength="32" required></div><div class="field"><label for="staff-role-form">Role</label><select class="select" id="staff-role-form" name="role"><option value="cashier">Cashier</option><option value="kitchen">Kitchen</option><option value="manager">Manager</option><option value="developer">Developer (full access)</option></select></div>
      <div class="field span-2"><label for="staff-pass-form">Temporary password</label><input class="input" id="staff-pass-form" name="password" type="password" minlength="10" maxlength="200" required placeholder="At least 10 characters"><span class="field-hint">Share it privately. The staff member can begin signing in straight away.</span></div></div>`,
    'Create account',async data=>{await api.staffCreate(state.token,data);showToast('Staff account created');await renderView();});
}
function paymentModal(order,refund=false){
  const max=refund?order.paid:order.balance;
  openFormModal(refund?'Issue a refund':`Record payment · ${order.orderNo}`,refund?'Only payments already recorded can be refunded.':'Enter the amount received from the customer.',
    `${moneyField(max,'amount',refund?'Refund amount (Rs.)':'Amount received (Rs.)')}<div class="field" style="margin-top:13px"><label for="payment-method-form">Method</label><select class="select" id="payment-method-form" name="method"><option value="cash">Cash</option><option value="card">Card</option><option value="bank">Bank transfer</option><option value="online">Online</option></select></div><div class="field" style="margin-top:13px"><label for="payment-note-form">Note <span class="muted">(optional)</span></label><input class="input" id="payment-note-form" name="note" maxlength="160" placeholder="Reference or short note"></div>`,
    refund?'Record refund':'Add payment',async data=>{const updated=refund?await api.orderRefund(state.token,order.id,data):await api.orderPayment(state.token,order.id,data);showToast(refund?'Refund recorded':'Payment recorded',`${money(data.amount)} · ${money(updated.balance)} balance remaining`);setTimeout(()=>showOrderDetails(order.id),30);});
}

async function showCustomerHistory(customer){
  const rows=await api.customerHistory(state.token,customer.id);
  const body=rows.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Order</th><th>Date</th><th>Status</th><th>Total</th><th>Balance</th></tr></thead><tbody>${rows.map(o=>`<tr data-action="order-detail" data-id="${esc(o.id)}"><td class="table-primary">${esc(o.orderNo)}</td><td>${dateLabel(o.createdAt,true)}</td><td>${badge(o.status)}</td><td class="price">${money(o.total)}</td><td>${o.balance?money(o.balance):'—'}</td></tr>`).join('')}</tbody></table></div>`:emptyState('▤','No orders yet','Orders linked to this customer will show here.');
  openInfoModal(customer.name,`${customer.phone||'No phone'}${customer.email?` · ${customer.email}`:''}`,body,'<button class="btn btn-secondary btn-small" data-close>Close</button>',true);
}

document.addEventListener('click',async event=>{
  const viewButton=event.target.closest('[data-view]');
  if(viewButton){event.preventDefault();await navigate(viewButton.dataset.view);return;}
  if(event.target.closest('[data-close]'))return;
  const action=event.target.closest('[data-action]');if(!action)return;
  event.preventDefault();const id=action.dataset.id;
  try{
    switch(action.dataset.action){
      case 'new-order': state.cart={};state.orderDraft={};state.orderType='takeaway';state.deliveryArea='town';await navigate('newOrder');break;
      case 'reload-view': await renderView();break;
      case 'order-detail': if(id)await showOrderDetails(id);break;
      case 'order-filter-status': state.orderFilters.status=action.dataset.status;await renderView();break;
      case 'order-type': captureOrderDraft();state.orderType=action.dataset.type;await renderView();break;
      case 'cart-add': {
        captureOrderDraft();const dish=state.menuCache.find(x=>x.id===id);if(!dish)throw new Error('Refresh the menu and try again.');
        state.cart[id]??={id:dish.id,name:dish.name,price:dish.price,quantity:0};state.cart[id].quantity++;
        await renderView();break;
      }
      case 'cart-qty': {
        captureOrderDraft();const item=state.cart[id];if(item){item.quantity+=Number(action.dataset.delta);if(item.quantity<=0)delete state.cart[id];}
        await renderView();break;
      }
      case 'menu-add': addMenuModal();break;
      case 'menu-edit': {const item=(await api.menuManageList(state.token,{})).find(x=>x.id===id);if(item)addMenuModal(item);break;}
      case 'menu-archive': {
        const item=(await api.menuManageList(state.token,{})).find(x=>x.id===id);
        if(item)confirmation('Hide this dish?',`${item.name} will no longer appear in new orders. Existing receipts will keep the original details.`,'Hide dish',async()=>{await api.menuArchive(state.token,id);showToast('Dish hidden from new orders');await renderView();},true);
        break;
      }
      case 'menu-enable': {
        const item=(await api.menuManageList(state.token,{})).find(x=>x.id===id);
        if(item){await api.menuSave(state.token,{...item,available:true});showToast('Dish is available again');await renderView();}
        break;
      }
      case 'customer-add': addCustomerModal();break;
      case 'customer-edit': {const customer=(await api.customersList(state.token,'')).find(x=>x.id===id);if(customer)addCustomerModal(customer);break;}
      case 'customer-history': {const customer=(await api.customersList(state.token,'')).find(x=>x.id===id);if(customer)await showCustomerHistory(customer);break;}
      case 'customer-archive': {
        const customer=(await api.customersList(state.token,'')).find(x=>x.id===id);
        if(customer)confirmation('Archive this customer?',`${customer.name} will be removed from this list. Existing orders and receipts will be kept.`,'Archive',async()=>{await api.customerArchive(state.token,id);showToast('Customer archived');await renderView();},true);
        break;
      }
      case 'stock-add': addStockModal();break;
      case 'stock-edit': {const item=(await api.stockList(state.token,'')).find(x=>x.id===id);if(item)addStockModal(item);break;}
      case 'stock-adjust': {const item=(await api.stockList(state.token,'')).find(x=>x.id===id);if(item)adjustmentModal(item);break;}
      case 'stock-delete': {
        const item=(await api.stockList(state.token,'')).find(x=>x.id===id);
        if(item)confirmation('Remove this stock item?',`${item.name} will be removed from the current count. Its previous movement history is retained.`,'Remove item',async()=>{await api.stockDelete(state.token,id);showToast('Stock item removed');await renderView();},true);
        break;
      }
      case 'stock-history': {
        const rows=await api.stockHistory(state.token);
        const content=rows.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Item</th><th>Movement</th><th>Before → after</th><th>Reason</th><th>When</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${esc(x.itemName)}</td><td style="text-transform:capitalize">${esc(x.direction)} ${Number(x.quantity).toLocaleString()}</td><td>${Number(x.previousQuantity).toLocaleString()} → ${Number(x.newQuantity).toLocaleString()}</td><td>${esc(x.reason)}</td><td>${dateLabel(x.createdAt,true)}</td></tr>`).join('')}</tbody></table></div>`:emptyState('▧','No movements recorded','Opening balances and count changes will be recorded here.');
        openInfoModal('Stock movement history','Most recent stock count changes',content,'<button class="btn btn-secondary btn-small" data-close>Close</button>',true);break;
      }
      case 'report-export': {
        const from=$('#report-from')?.value,to=$('#report-to')?.value;const result=await api.reportExport(state.token,{from,to});
        if(!result.canceled)showToast('Sales report exported',result.filePath);break;
      }
      case 'settings-tab': state.settingsTab=action.dataset.tab;await renderView();break;
      case 'staff-add': addStaffModal();break;
      case 'staff-toggle': {
        const active=action.dataset.active==='true',staff=(await api.staffList(state.token)).find(x=>x.id===id);
        if(staff)confirmation(`${active?'Enable':'Disable'} this account?`,`${staff.displayName} ${active?'will be able to sign in again':'will no longer be able to sign in'}. Existing orders and activity are kept.`,active?'Enable account':'Disable account',async()=>{await api.staffSetActive(state.token,id,active);showToast(active?'Account enabled':'Account disabled');await renderView();},!active);
        break;
      }
      case 'email-test': {
        action.disabled=true;action.textContent='Testing…';try{const message=await api.emailTest(state.token);showToast(message);}finally{action.disabled=false;action.textContent='Test connection';}break;
      }
      case 'backup-create': {
        const result=await api.backupCreate(state.token);showToast('Local backup created',result.filePath);await renderView();break;
      }
      case 'backup-export': {
        const result=await api.backupExport(state.token);if(!result.canceled)showToast('Portable backup exported · unencrypted',result.filePath);break;
      }
      case 'backup-restore': confirmation('Restore restaurant data?',
        'This replaces the current orders, customers, staff and settings with data in the selected backup. A safety backup is made first. You will sign in again after restore.',
        'Choose backup file',async()=>{const result=await api.restoreChoose(state.token);if(!result.canceled)showToast('Data restored','Please sign in using an account from the backup.');},true);break;
      case 'update-check': {
        const result=await api.updateCheck(state.token);state.lastUpdate={state:result.configured?'checking':'idle',message:result.message||'Checking for updates…'};
        showToast(result.message||'Checking for updates');await renderView();break;
      }
      case 'update-download': await api.updateDownload(state.token);showToast('Update download started');break;
      case 'update-install': await api.updateInstall(state.token);break;
      case 'receipt-save': {
        const result=await api.receiptSave(state.token,id);if(!result.canceled)showToast('Receipt PDF saved',result.filePath);break;
      }
      case 'email-receipt': {
        action.disabled=true;action.textContent='Sending…';try{const result=await api.emailReceipt(state.token,id);showToast('Receipt sent',`Accepted for ${result.recipient}`);closeModal();}finally{if(action.isConnected){action.disabled=false;action.textContent='Email receipt';}}break;
      }
      case 'payment-add': {const order=await api.orderGet(state.token,id);paymentModal(order,false);break;}
      case 'payment-refund': {const order=await api.orderGet(state.token,id);paymentModal(order,true);break;}
      case 'order-status-save': {
        const status=$('#status-change')?.value;if(!status)break;
        await api.orderStatus(state.token,id,status);showToast('Order status updated');closeModal();await renderView();setTimeout(()=>showOrderDetails(id),20);break;
      }
      case 'kitchen-status': {
        await api.orderStatus(state.token,id,action.dataset.next);showToast(`Order moved to ${niceStatus(action.dataset.next)}`);await renderView();break;
      }
      case 'order-cancel': {
        const o=await api.orderGet(state.token,id);
        openFormModal(`Cancel ${o.orderNo}`,'Cancelled sales are excluded from sales totals. Add a short reason for the audit history.',
          '<div class="field"><label for="cancel-reason">Reason</label><input class="input" id="cancel-reason" name="reason" required maxlength="180" placeholder="Customer cancelled, duplicate order…"></div>',
          'Cancel order',async data=>{await api.orderCancel(state.token,id,data.reason);showToast('Order cancelled',o.orderNo);await renderView();});break;
      }
      default: break;
    }
  }catch(error){showToast(error.message,'',true);}
});

document.addEventListener('submit',async event=>{
  const form=event.target;
  try{
    if(form.id==='new-order-form'){
      event.preventDefault();if(!Object.keys(state.cart).length)throw new Error('Add a dish to the order first.');
      const data=Object.fromEntries(new FormData(form).entries());
      data.orderType=state.orderType;data.items=Object.values(state.cart).map(x=>({menuItemId:x.id,quantity:x.quantity}));
      data.deliveryArea=state.orderType==='delivery'?(state.deliveryArea==='other'?'Outside town area':state.settings.delivery_area):'';
      data.outsideTown=state.orderType==='delivery'&&state.deliveryArea==='other';
      data.discount=Number(data.discount||0);data.paidNow=Number(data.paidNow||0);
      const created=await api.orderCreate(state.token,data);state.cart={};state.orderDraft={};showToast('Order saved',`${created.orderNo} · ${money(created.total)}`);state.view='orders';await renderView();await showOrderDetails(created.id);
    }else if(form.id==='report-form'){
      event.preventDefault();state.reportRange=Object.fromEntries(new FormData(form).entries());await renderView();
    }else if(form.id==='restaurant-settings-form'){
      event.preventDefault();const data=Object.fromEntries(new FormData(form).entries());state.settings=await api.settingsSave(state.token,data);
      $('#crumb').textContent=state.settings.business_name.toUpperCase();$('#footer-location').textContent=`${state.settings.location||'Anuradhapura'} · Sri Lanka`;showToast('Restaurant details saved');await renderView();
    }else if(form.id==='smtp-form'){
      event.preventDefault();const data=Object.fromEntries(new FormData(form).entries());data.smtp_secure=form.querySelector('[name=smtp_secure]').checked?'true':'false';
      state.settings=await api.settingsSave(state.token,data);showToast('Email settings saved securely');await renderView();
    }else if(form.id==='permissions-form'){
      event.preventDefault();const changes=Array.from(form.querySelectorAll('input[data-role][data-permission]')).map(input=>({role:input.dataset.role,permission:input.dataset.permission,enabled:input.checked}));
      await api.saveRolePermissions(state.token,changes);showToast('Role permissions saved');await renderView();
    }else if(form.id==='retention-form'){
      event.preventDefault();state.settings=await api.settingsSave(state.token,Object.fromEntries(new FormData(form).entries()));showToast('Backup retention saved');await renderView();
    }else if(form.id==='update-feed-form'){
      event.preventDefault();state.settings=await api.settingsSave(state.token,Object.fromEntries(new FormData(form).entries()));state.lastUpdate={state:'idle',message:'Update feed saved. Check now to look for a release.'};showToast('Update feed saved');await renderView();
    }
  }catch(error){event.preventDefault();showToast(error.message,'',true);}
});

let searchTimer;
document.addEventListener('input',event=>{
  const target=event.target;
  if(target.id==='discount-input'||target.id==='paid-now'){captureOrderDraft();updateOrderTotalPreview();return;}
  if(target.id==='order-search'){state.orderFilters.search=target.value;clearTimeout(searchTimer);searchTimer=setTimeout(()=>renderView(),220);}
  if(target.id==='customer-search'){state.customerSearch=target.value;clearTimeout(searchTimer);searchTimer=setTimeout(()=>renderView(),220);}
  if(target.id==='stock-search'){state.stockSearch=target.value;clearTimeout(searchTimer);searchTimer=setTimeout(()=>renderView(),220);}
  if(target.id==='menu-search'){state.menuSearch=target.value;clearTimeout(searchTimer);searchTimer=setTimeout(()=>renderView(),220);}
});
document.addEventListener('change',event=>{
  const target=event.target;
  if(target.id==='order-date'){state.orderFilters.date=target.value;renderView();}
  if(target.id==='delivery-area'){captureOrderDraft();state.deliveryArea=target.value;updateOrderTotalPreview();}
  if(target.id==='status-change'&&state.user?.role==='kitchen'){
    const update=$('#modal-host [data-action="order-status-save"]');if(update)update.disabled=!['preparing','ready'].includes(target.value);
  }
});
$('#profile-button').addEventListener('click',()=>confirmation('Sign out of Polkatu Handa Manager?',`Signed in as ${state.user?.displayName||''}. Your work has been saved locally.`,'Sign out',async()=>{
  if(state.token)await api.logout(state.token);state.token=null;state.user=null;state.settings=null;$('#app-shell').hidden=true;$('#auth-root').hidden=false;renderAuth('login');
}));
window.addEventListener('keydown',async event=>{
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='n'&&can('orders.create')){event.preventDefault();state.cart={};state.orderDraft={};await navigate('newOrder');}
  if(event.key==='Escape'&&$('#modal-host').firstElementChild)closeModal();
});
api.onUpdate(payload=>{
  state.lastUpdate=payload;const status=$('#update-status');
  if(status){status.className=`update-status ${esc(payload.state)}`;status.textContent=payload.message+(payload.percent!=null?` · ${payload.percent}%`:'');}
  if(payload.state==='available'||payload.state==='downloaded')showToast(payload.message);
  if(payload.state==='current')showToast(payload.message);
  if(payload.state==='error')showToast(payload.message,'',true);
  if(['available','downloaded'].includes(payload.state)&&state.view==='settings'&&state.settingsTab==='data')renderView();
});
api.onSessionExpired(payload=>{
  state.token=null;state.user=null;state.settings=null;$('#modal-host').replaceChildren();$('#app-shell').hidden=true;$('#auth-root').hidden=false;renderAuth('login',payload?.message||'Please sign in again.');
});
boot();
