import { z } from 'zod';
export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
export const fail = (status, message) => { throw new ApiError(status, message); };
export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) fail(400, 'البيانات غير صالحة. يرجى مراجعة الحقول والمحاولة مجدداً.');
  return result.data;
}
const text = (min, max) => z.string().trim().min(min).max(max);
const short = text(1, 100);
const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const email = z.string().trim().toLowerCase().max(254).email();
const password = z.string().min(12).max(128);
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const category = z.enum(['food', 'fashion', 'electronics', 'home', 'beauty', 'grocery']);
const money = z.number().finite().min(0).max(100000).refine(n => Math.abs(n * 1000 - Math.round(n * 1000)) < 0.000001);
const stock = z.number().int().min(0).max(1000000);
const commissionBps = z.number().int().min(0).max(10000);
const status = z.enum(['active', 'suspended']);
const note = text(0, 1000).optional().default('');
const list = z.array(short).min(1).max(40).refine(items => new Set(items).size === items.length);
const specs = z.record(text(1, 80), text(1, 300)).refine(value => Object.keys(value).length <= 20 && !Object.keys(value).some(k => ['__proto__', 'constructor', 'prototype'].includes(k)));
const productFields = { name: text(2, 160), category, price: money, stock, description: text(10, 3000), specs, variants: list, image: text(1, 200) };
const storeFields = { name: text(2, 100), city: short, category, description: text(0, 2000), deliveryCities: list, responseTime: short, commissionBps, status };
const courierFields = { name: text(2, 100), description: text(0, 2000), cities: list, types: list, eta: short, basePrice: money, status };
const settingsFields = { name: text(2, 100), supportEmail: z.union([email, z.literal('')]), notice: text(0, 1000), commissionBps };
const partial = fields => z.object(fields).partial().strict().refine(value => Object.keys(value).length > 0);
export const schemas = {
  empty: z.object({}).strict(),
  access: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/) }).strict(),
  setup: z.object({ name: text(2, 100), email, password }).strict(),
  login: z.object({ email, password: z.string().min(1).max(128) }).strict(),
  forgotPassword: z.object({ email }).strict(),
  resetPassword: z.object({ token, password }).strict(),
  updateProfile: z.object({ name: text(2, 100) }).strict(),
  acceptInvite: z.object({ token, name: text(2, 100), password }).strict(),
  inviteQuery: z.object({ token }).strict(),
  changePassword: z.object({ currentPassword: z.string().min(1).max(128), newPassword: password }).strict(),
  productId: z.object({ productId: id }).strict(),
  product: z.object({ ...productFields, storeId: id.optional(), status: z.enum(['draft', 'pending']) }).strict(),
  productPatch: partial({ ...productFields, status: z.enum(['draft', 'pending', 'archived', 'archive']).transform(s => s === 'archive' ? 'archived' : s) }),
  review: z.object({ decision: z.enum(['approve', 'reject']), note }).strict(),
  order: z.object({ productId: id, quantity: z.number().int().min(1).max(20), variant: short, city: short, kind: z.enum(['purchase', 'sourcing']), note }).strict(),
  orderStatus: z.object({ status: z.enum(['accepted', 'preparing', 'ready', 'in_transit', 'delivered', 'cancelled']) }).strict(),
  delivery: z.object({ courierId: id, fromCity: short, toCity: short, parcelType: short, note }).strict(),
  ticket: z.object({ subject: text(3, 160), message: text(5, 3000), productId: id.optional() }).strict(),
  reply: z.object({ reply: text(1, 3000), status: z.enum(['answered', 'closed']) }).strict(),
  store: z.object(storeFields).strict(), storePatch: partial(storeFields),
  courier: z.object(courierFields).strict(), courierPatch: partial(courierFields),
  settings: partial(settingsFields),
  invite: z.object({ email, role: z.enum(['customer', 'merchant', 'courier']), storeId: id.optional(), courierId: id.optional() }).strict(),
  userPatch: z.object({ active: z.boolean() }).strict(),
};