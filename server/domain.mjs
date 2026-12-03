import { randomUUID, randomBytes } from 'node:crypto';
import { schemas, parse, fail } from './validation.mjs';
import { publicUser, publicInvite, iso } from './db.mjs';
import { digest, randomToken } from './security.mjs';

const round = amount => Math.round(amount * 1000) / 1000;
const owner = user => { if (user.role !== 'owner') fail(403, 'هذه العملية متاحة لمالك المنصة فقط.'); };
const capacity = (items, max) => { if (items.length >= max) fail(409, 'وصلت إلى الحد المسموح به حالياً. تواصل مع المالك.'); };
const publicOrder = ({ _inventoryDeducted, ...order }) => order;
export const canSeeProduct = (state, user, product) => (user && user.role === 'owner')
  || (user && user.role === 'merchant' && user.storeId === product.storeId)
  || (product.status === 'published' && state.stores.some(store => store.id === product.storeId && store.status === 'active'));
export const canSeeOrder = (user, order) => Boolean(user) && (user.role === 'owner' || order.customerId === user.id
  || (user.role === 'merchant' && user.storeId === order.storeId && ['purchase', 'sourcing'].includes(order.kind))
  || (user.role === 'courier' && user.courierId === order.courierId && order.kind === 'delivery'));
export function buildPublicState(state, csrfToken = null) {
  const products = state.products.filter(product => canSeeProduct(state, null, product));
  return {
    demo: false,
    environment: 'staging',
    csrfToken,
    user: null,
    products,
    stores: state.stores.filter(s => s.status === 'active'),
    couriers: state.couriers.filter(c => c.status === 'active'),
    orders: [],
    favorites: [],
    restockRequests: [],
    tickets: [],
    priceAlerts: [],
    settings: state.settings,
  };
}
export function buildState(store, state, user, csrfToken) {
  if (!user) return buildPublicState(state, csrfToken);
  const products = state.products.filter(product => canSeeProduct(state, user, product));
  const visibleIds = new Set(products.map(product => product.id));
  const prefs = store.preferences(user.id);
  const priceAlerts = typeof store.listPriceAlerts === 'function' ? store.listPriceAlerts(user) : [];
  const result = { demo: false, environment: 'staging', csrfToken, user, products,
    stores: state.stores.filter(s => s.status === 'active' || user.role === 'owner' || s.id === user.storeId),
    couriers: state.couriers.filter(c => c.status === 'active' || user.role === 'owner' || c.id === user.courierId),
    orders: state.orders.filter(order => canSeeOrder(user, order)).map(publicOrder),
    favorites: prefs.favorites.filter(id => visibleIds.has(id)), restockRequests: prefs.restockRequests.filter(id => visibleIds.has(id)),
    tickets: state.tickets.filter(ticket => user.role === 'owner' || ticket.userId === user.id), priceAlerts, settings: state.settings };
  if (user.role === 'owner') {
    const users = store.db.prepare('SELECT * FROM users ORDER BY created_at DESC').all().map(publicUser);
    result.admin = { users, invites: store.db.prepare('SELECT * FROM invites ORDER BY created_at DESC').all().map(publicInvite),
      audit: store.db.prepare('SELECT id,action,actor_name AS actorName,entity_id AS entityId,created_at AS createdAt FROM audit ORDER BY created_at DESC,rowid DESC LIMIT 500').all(),
      stats: { stores: state.stores.length, products: state.products.length, orders: state.orders.length, users: users.length } };
  }
  return result;
}
export function activeStore(state, storeId) {
  const store = state.stores.find(s => s.id === storeId);
  if (!store || store.status !== 'active') fail(403, 'المتجر غير نشط حالياً.');
  return store;
}
export function publishedProduct(state, productId) {
  const product = state.products.find(p => p.id === productId && p.status === 'published');
  if (!product || !state.stores.some(s => s.id === product.storeId && s.status === 'active')) fail(404, 'المنتج غير متاح.');
  return product;
}
export function requireMerchant(state, user, storeId) {
  if (user.role !== 'owner' && (user.role !== 'merchant' || user.storeId !== storeId)) fail(403, 'لا تملك صلاحية تعديل هذا المتجر.');
  return activeStore(state, storeId);
}
export function installDomain(app, ctx) {
  const { store, security, publicOrigin, accessToken, knownImages } = ctx;
  const { db } = store;
  function imageAllowed(state, user, image, storeId) {
    if (knownImages.has(image)) return;
    const match = /^\/media\/([a-f0-9-]{36}\.webp)$/.exec(image);
    if (!match) fail(400, 'يرجى اختيار صورة محلية أو رفع صورة صحيحة.');
    const upload = db.prepare('SELECT * FROM uploads WHERE filename=?').get(match[1]);
    if (!upload || !(user.role === 'owner' || upload.user_id === user.id || state.products.some(p => p.storeId === storeId && p.image === image))) fail(403, 'هذه الصورة غير متاحة لحسابك.');
  }
  function mutate(schema, action) {
    return (req, res) => {
      const input = parse(schema, req.body);
      const result = store.tx(() => {
        const identity = security.requireCurrent(req);
        security.csrf(req, identity);
        const state = store.read();
        const extra = action(state, input, identity.user, req);
        store.save(state);
        const response = buildState(store, state, identity.user, identity.csrf);
        return extra ? { state: response, ...extra } : response;
      });
      res.json(result);
    };
  }
  app.get('/api/state', (req, res) => {
    const current = security.current(req);
    res.json(buildState(store, store.read(), current.user, current.csrf));
  });
  for (const [route, key] of [['favorites', 'favorites'], ['restock', 'restockRequests']]) {
    app.post(`/api/${route}`, mutate(schemas.productId, (state, input, user) => {
      publishedProduct(state, input.productId);
      const prefs = store.preferences(user.id);
      const index = prefs[key].indexOf(input.productId);
      if (route === 'favorites' && index >= 0) prefs[key].splice(index, 1);
      else if (index < 0) { capacity(prefs[key], 1000); prefs[key].push(input.productId); }
      store.savePreferences(user.id, prefs);
    }));
  }
  app.post('/api/orders', mutate(schemas.order, (state, input, user) => {
    capacity(state.orders, 50000);
    capacity(state.orders.filter(o => o.customerId === user.id), 1000);
    const product = publishedProduct(state, input.productId);
    const merchant = activeStore(state, product.storeId);
    if (!product.variants.includes(input.variant)) fail(400, 'الخيار المحدد غير متاح لهذا المنتج.');
    if (!merchant.deliveryCities.includes(input.city)) fail(400, 'المتجر لا يغطي المدينة المحددة.');
    if (input.kind === 'purchase' && product.stock < input.quantity) fail(409, 'الكمية غير متوفرة حالياً. يمكنك إرسال طلب توفير.');
    const createdAt = iso();
    const total = round(product.price * input.quantity);
    const order = { id: randomUUID(), reference: 'SQ-' + randomBytes(5).toString('hex').toUpperCase(), ...input,
      customerId: user.id, customerName: user.name, status: 'requested', productName: product.name,
      storeId: product.storeId, storeName: merchant.name, image: product.image, price: product.price, total,
      productSnapshot: { name: product.name, description: product.description, specs: structuredClone(product.specs), variant: input.variant, image: product.image },
      commissionBps: merchant.commissionBps, commissionEstimate: input.kind === 'purchase' ? round(total * merchant.commissionBps / 10000) : 0,
      createdAt, history: [{ status: 'requested', at: createdAt, actor: user.role }], _inventoryDeducted: false };
    state.orders.unshift(order);
    store.audit('order.requested', user, order.id);
  }));
  app.post('/api/delivery', mutate(schemas.delivery, (state, input, user) => {
    capacity(state.orders, 50000); capacity(state.orders.filter(o => o.customerId === user.id), 1000);
    const courier = state.couriers.find(c => c.id === input.courierId && c.status === 'active');
    if (!courier) fail(404, 'شركة التوصيل غير متاحة.');
    if (!courier.cities.includes(input.fromCity) || !courier.cities.includes(input.toCity)) fail(400, 'شركة التوصيل لا تغطي المدينتين المحددتين.');
    if (!courier.types.includes(input.parcelType)) fail(400, 'نوع الشحنة غير مدعوم.');
    const createdAt = iso();
    const order = { id: randomUUID(), reference: 'DL-' + randomBytes(5).toString('hex').toUpperCase(), ...input,
      kind: 'delivery', customerId: user.id, customerName: user.name, status: 'requested', courierName: courier.name,
      price: courier.basePrice, total: courier.basePrice, commissionBps: 0, commissionEstimate: 0,
      createdAt, history: [{ status: 'requested', at: createdAt, actor: user.role }] };
    state.orders.unshift(order); store.audit('delivery.requested', user, order.id);
  }));
  app.post('/api/orders/:id/status', mutate(schemas.orderStatus, (state, input, user, req) => {
    const order = state.orders.find(o => o.id === req.params.id);
    if (!order || !canSeeOrder(user, order)) fail(404, 'الطلب غير موجود.');
    const customerCancellation = order.customerId === user.id && order.status === 'requested' && input.status === 'cancelled';
    if (!customerCancellation && user.role !== 'owner') {
      if (user.role === 'merchant' && user.storeId === order.storeId && ['purchase', 'sourcing'].includes(order.kind)) activeStore(state, user.storeId);
      else if (user.role === 'courier' && user.courierId === order.courierId && order.kind === 'delivery') {
        if (!state.couriers.some(c => c.id === user.courierId && c.status === 'active')) fail(403, 'شركة التوصيل غير نشطة.');
      } else fail(403, 'لا تملك صلاحية تغيير حالة هذا الطلب.');
    }
    const transitions = order.kind === 'sourcing' ? { requested: ['accepted', 'cancelled'], accepted: ['cancelled'] }
      : { requested: ['accepted', 'cancelled'], accepted: ['preparing', 'cancelled'], preparing: ['ready', 'cancelled'], ready: ['in_transit', 'cancelled'], in_transit: ['delivered'] };
    if (!transitions[order.status]?.includes(input.status)) fail(409, 'لا يمكن الانتقال إلى هذه الحالة من الحالة الحالية.');
    if (order.kind === 'purchase') {
      const product = state.products.find(p => p.id === order.productId);
      if (input.status === 'accepted') {
        if (!product || product.stock < order.quantity) fail(409, 'لم تعد الكمية المطلوبة متوفرة.');
        product.stock -= order.quantity; product.updatedAt = iso(); order._inventoryDeducted = true;
      }
      if (input.status === 'cancelled' && order._inventoryDeducted) {
        if (!product) fail(409, 'تعذر تحديث مخزون الطلب.');
        product.stock += order.quantity; product.updatedAt = iso(); order._inventoryDeducted = false;
      }
    }
    order.status = input.status;
    order.history.push({ status: input.status, at: iso(), actor: user.role });
    store.audit(`order.${input.status}`, user, order.id);
  }));
  app.post('/api/products', mutate(schemas.product, (state, input, user) => {
    if (user.role !== 'owner' && input.storeId !== undefined) fail(403, 'يتم تحديد المتجر من حساب التاجر.');
    const storeId = user.role === 'owner' ? input.storeId : user.storeId;
    requireMerchant(state, user, storeId);
    capacity(state.products, 10000); capacity(state.products.filter(p => p.storeId === storeId), 1000);
    imageAllowed(state, user, input.image, storeId);
    const now = iso();
    const product = { ...input, id: randomUUID(), storeId, rating: 0, reviewCount: 0, tags: [], featured: false, createdAt: now, updatedAt: now };
    state.products.unshift(product); store.audit('product.created', user, product.id);
  }));
  app.patch('/api/products/:id', mutate(schemas.productPatch, (state, input, user, req) => {
    const product = state.products.find(p => p.id === req.params.id);
    if (!product || (user.role !== 'owner' && !(user.role === 'merchant' && user.storeId === product.storeId))) fail(404, 'المنتج غير موجود في متجرك.');
    requireMerchant(state, user, product.storeId);
    const priceChanged = 'price' in input && Number(input.price) !== Number(product.price);
    if (priceChanged && user.role !== 'merchant') {
      fail(403, 'تعديل سعر المنتج متاح لحساب التاجر فقط.');
    }
    const oldPrice = Number(product.price);
    if (input.image) imageAllowed(state, user, input.image, product.storeId);
    const contentChanged = ['name', 'category', 'description', 'specs', 'variants', 'image'].some(key => key in input && JSON.stringify(input[key]) !== JSON.stringify(product[key]));
    const wasPublished = product.status === 'published';
    Object.assign(product, input, { updatedAt: iso() });
    if (wasPublished && contentChanged && !['draft', 'archived'].includes(input.status)) product.status = 'pending';
    if (product.status === 'pending') delete product.reviewNote;
    if (priceChanged && typeof store.addPriceAlert === 'function') {
      store.addPriceAlert({
        storeId: product.storeId,
        productId: product.id,
        productName: product.name,
        oldPrice,
        newPrice: Number(product.price),
        actorName: user.name,
      });
    }
    store.audit('product.updated', user, product.id);
  }));
  app.delete('/api/products/:id', (req, res) => {
    const current = security.requireCurrent(req, true);
    security.csrf(req, current);
    const productId = String(req.params.id ?? '').trim();
    if (!productId) fail(400, 'معرّف المنتج غير صالح.');
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : '';
    const outcome = store.tx(() => {
      const state = store.read();
      const index = state.products.findIndex(p => p.id === productId);
      if (index === -1) fail(404, 'المنتج غير موجود.');
      const product = state.products[index];
      const isOwner = current.user.role === 'owner';
      const isStoreMerchant = current.user.role === 'merchant' && current.user.storeId === product.storeId;
      if (!isOwner && !isStoreMerchant) fail(403, 'لا تملك صلاحية حذف هذا المنتج.');
      if (isStoreMerchant) activeStore(state, product.storeId);

      const hasOrders = state.orders.some(order => order.productId === productId);
      if (hasOrders) {
        product.status = 'archived';
        product.stock = 0;
        product.updatedAt = iso();
        state.favorites = state.favorites.filter(id => id !== productId);
        state.restockRequests = state.restockRequests.filter(id => id !== productId);
        store.save(state);
        store.audit('product.archived', current.user, productId);
        return {
          mode: 'archived',
          message: 'المنتج مرتبط بطلبات سابقة، لذلك تم إخفاؤه وأرشفته بدل حذفه نهائياً.',
          state: buildState(store, state, current.user, current.csrf),
        };
      }

      const [deleted] = state.products.splice(index, 1);
      state.favorites = state.favorites.filter(id => id !== productId);
      state.restockRequests = state.restockRequests.filter(id => id !== productId);
      store.save(state);
      store.audit('product.deleted', current.user, productId);
      return {
        mode: 'deleted',
        message: 'تم حذف المنتج بنجاح.',
        deletedName: deleted.name,
        reason: reason || null,
        state: buildState(store, state, current.user, current.csrf),
      };
    });
    res.json({ ok: true, ...outcome });
  });
  app.post('/api/products/:id/review', mutate(schemas.review, (state, input, user, req) => {
    owner(user);
    const product = state.products.find(p => p.id === req.params.id);
    if (!product) fail(404, 'المنتج غير موجود.');
    if (product.status !== 'pending') fail(409, 'يمكن مراجعة المنتجات التي تنتظر الموافقة فقط.');
    if (input.decision === 'approve') activeStore(state, product.storeId);
    product.status = input.decision === 'approve' ? 'published' : 'rejected';
    product.reviewNote = input.note; product.updatedAt = iso();
    store.audit(`product.${product.status}`, user, product.id);
  }));
  app.post('/api/tickets', mutate(schemas.ticket, (state, input, user) => {
    if (input.productId) publishedProduct(state, input.productId);
    capacity(state.tickets, 20000); capacity(state.tickets.filter(ticket => ticket.userId === user.id), 200);
    const ticket = { id: randomUUID(), ...input, userId: user.id, userName: user.name, status: 'open', createdAt: iso() };
    state.tickets.unshift(ticket); store.audit('ticket.created', user, ticket.id);
  }));
  for (const kind of ['stores', 'couriers']) {
    const schema = kind === 'stores' ? schemas.store : schemas.courier;
    const patchSchema = kind === 'stores' ? schemas.storePatch : schemas.courierPatch;
    app.post(`/api/admin/${kind}`, mutate(schema, (state, input, user) => {
      owner(user); capacity(state[kind], 500);
      const entity = { ...input, id: randomUUID(), initials: input.name.trim().split(/\s+/).slice(0, 2).map(part => [...part][0]).join(''),
        color: kind === 'stores' ? '#e4ebe6' : '#e4e9ef', rating: 0, reviewCount: 0 };
      state[kind].unshift(entity); store.audit(`${kind}.created`, user, entity.id);
    }));
    app.patch(`/api/admin/${kind}/:id`, mutate(patchSchema, (state, input, user, req) => {
      owner(user);
      const entity = state[kind].find(item => item.id === req.params.id);
      if (!entity) fail(404, 'السجل غير موجود.');
      Object.assign(entity, input);
      store.audit(`${kind}.${input.status === 'suspended' ? 'suspended' : 'updated'}`, user, entity.id);
    }));
  }
  app.post('/api/admin/invites', mutate(schemas.invite, (state, input, user, req) => {
    owner(user);
    if (input.role === 'merchant') { if (!input.storeId || input.courierId) fail(400, 'اختر المتجر المناسب لدعوة التاجر.'); activeStore(state, input.storeId); }
    else if (input.role === 'courier') {
      if (!input.courierId || input.storeId || !state.couriers.some(c => c.id === input.courierId && c.status === 'active')) fail(400, 'اختر شركة توصيل نشطة للدعوة.');
    } else if (input.storeId || input.courierId) fail(400, 'دعوة العميل لا ترتبط بمتجر أو شركة توصيل.');
    if (db.prepare('SELECT id FROM users WHERE email=?').get(input.email)) fail(409, 'يوجد حساب بهذا البريد الإلكتروني.');
    if (db.prepare('SELECT id FROM invites WHERE email=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at>?').get(input.email, iso())) fail(409, 'توجد دعوة نشطة لهذا البريد.');
    const id = randomUUID(); const token = randomToken(); const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
    db.prepare('INSERT INTO invites(id,email,role,store_id,courier_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id, input.email, input.role, input.storeId ?? null, input.courierId ?? null, digest(token), expiresAt, iso());
    store.audit('invite.created', user, id);
    const origin = publicOrigin ?? `${req.protocol}://${req.get('host')}`;
    return { invite: { id, token, expiresAt, url: `${origin}/access#access=${encodeURIComponent(accessToken)}&invite=${encodeURIComponent(token)}` } };
  }));
  app.post('/api/admin/invites/:id/revoke', mutate(schemas.empty, (_state, _input, user, req) => {
    owner(user);
    const invitation = db.prepare('SELECT * FROM invites WHERE id=?').get(req.params.id);
    if (!invitation) fail(404, 'الدعوة غير موجودة.');
    if (invitation.used_at) fail(409, 'تم استخدام الدعوة بالفعل. يمكنك تعطيل الحساب من إدارة المستخدمين.');
    if (!invitation.revoked_at) db.prepare('UPDATE invites SET revoked_at=? WHERE id=?').run(iso(), invitation.id);
    store.audit('invite.revoked', user, invitation.id);
  }));
  app.patch('/api/admin/users/:id', mutate(schemas.userPatch, (_state, input, user, req) => {
    owner(user);
    const target = store.user(req.params.id);
    if (!target) fail(404, 'المستخدم غير موجود.');
    if (target.role === 'owner') fail(403, 'لا يمكن تعطيل حساب المالك من هذه الواجهة.');
    db.prepare('UPDATE users SET active=? WHERE id=?').run(input.active ? 1 : 0, target.id);
    if (!input.active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
    store.audit(`user.${input.active ? 'activated' : 'suspended'}`, user, target.id);
  }));
  app.patch('/api/admin/settings', mutate(schemas.settings, (state, input, user) => {
    owner(user); Object.assign(state.settings, input); store.audit('settings.updated', user, 'settings');
  }));
  app.post('/api/admin/tickets/:id/reply', mutate(schemas.reply, (state, input, user, req) => {
    owner(user);
    const ticket = state.tickets.find(ticket => ticket.id === req.params.id);
    if (!ticket) fail(404, 'طلب الدعم غير موجود.');
    Object.assign(ticket, input); store.audit('ticket.replied', user, ticket.id);
  }));
  app.get('/api/admin/export', (req, res) => {
    const current = security.requireCurrent(req); owner(current.user);
    const result = store.tx(() => {
      store.audit('admin.export', current.user, 'workspace');
      const state = buildState(store, store.read(), current.user, current.csrf);
      const { csrfToken, user, favorites, restockRequests, demo, ...safe } = state;
      return { exportedAt: iso(), ...safe };
    });
    res.attachment(`souqna-staging-${new Date().toISOString().slice(0, 10)}.json`).json(result);
  });
}