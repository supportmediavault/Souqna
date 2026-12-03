import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ArrowLeft, Check, CheckCircle2, ChevronLeft, ClipboardList, Copy, Download, Headphones, LayoutDashboard, LogOut, Package, Plus, RefreshCw, Search, Settings as SettingsIcon, ShieldCheck, Store as StoreIcon, Trash2, Truck, User, Users, X } from 'lucide-react'
import type { Courier, Invitation, Order, Product, Settings, State, Store, Ticket } from '../types'
import s from './AdminPanel.module.css'

export type AdminPanelProps = {
  state: State
  mutate: (path: string, body: unknown, message: string, method?: string) => Promise<any | false>
  onRefresh: () => void | Promise<unknown>
  onShop: () => void
  onAccount?: () => void
  onLogout?: () => void | Promise<unknown>
}
type Tab = 'overview' | 'stores' | 'couriers' | 'products' | 'orders' | 'users' | 'support' | 'settings' | 'audit'
type Confirmation = { title: string; text: string; action: string }
type InviteResult = { id: string; url: string; expiresAt: string; email: string }
type AdminContextValue = {
  state: State
  busy: boolean
  act: AdminPanelProps['mutate']
  confirm: (value: Confirmation) => Promise<boolean>
  exportData: () => Promise<void>
}
const AdminContext = createContext<AdminContextValue | null>(null)
function useAdmin() { return useContext(AdminContext)! }

const cities = ['عمّان', 'إربد', 'الزرقاء', 'البلقاء', 'مادبا', 'الكرك', 'الطفيلة', 'معان', 'العقبة', 'المفرق', 'جرش', 'عجلون']
const categories: Record<string, string> = { food: 'مطاعم ومأكولات', fashion: 'ملابس وإكسسوارات', electronics: 'إلكترونيات', home: 'البيت والمعيشة', beauty: 'العناية والجمال', grocery: 'بقالة وقهوة' }
const roles: Record<string, string> = { owner: 'المالك', merchant: 'تاجر', courier: 'شركة توصيل', customer: 'عميل' }
const statuses: Record<string, string> = { active: 'نشط', suspended: 'موقوف', draft: 'مسودة', pending: 'بانتظار المراجعة', published: 'منشور', rejected: 'مرفوض', archived: 'مؤرشف', requested: 'طلب جديد', accepted: 'مقبول', preparing: 'قيد التجهيز', ready: 'جاهز', in_transit: 'قيد التوصيل', delivered: 'مكتمل', cancelled: 'ملغى', open: 'مفتوحة', answered: 'تم الرد', closed: 'مغلقة' }
const auditActions: Record<string, string> = {
  'auth.owner_setup': 'إعداد حساب المالك', 'auth.login': 'تسجيل الدخول', 'auth.login_failed': 'محاولة دخول غير ناجحة', 'auth.logout': 'تسجيل الخروج', 'auth.registered': 'إنشاء حساب جديد', 'auth.invite_accepted': 'قبول دعوة', 'auth.password_changed': 'تغيير كلمة المرور', 'auth.password_reset_requested': 'طلب استعادة كلمة المرور',
  'stores.created': 'إضافة متجر', 'stores.updated': 'تحديث متجر', 'stores.suspended': 'إيقاف متجر', 'couriers.created': 'إضافة شركة توصيل', 'couriers.updated': 'تحديث شركة توصيل', 'couriers.suspended': 'إيقاف شركة توصيل',
  'product.created': 'إضافة منتج', 'product.updated': 'تحديث منتج', 'product.published': 'اعتماد ونشر منتج', 'product.rejected': 'رفض منتج', 'product.deleted': 'حذف منتج', 'image.uploaded': 'رفع صورة',
  'order.requested': 'إنشاء طلب', 'order.accepted': 'قبول طلب', 'order.preparing': 'بدء تجهيز طلب', 'order.ready': 'تجهيز طلب', 'order.in_transit': 'تحديث طلب إلى قيد التوصيل', 'order.delivered': 'إكمال طلب', 'order.cancelled': 'إلغاء طلب', 'delivery.requested': 'طلب عرض توصيل',
  'invite.created': 'إشاء دعوة', 'invite.revoked': 'إلغاء دعوة', 'user.activated': 'تفعيل حساب', 'user.suspended': 'إيقاف حساب', 'settings.updated': 'تحديث إعدادات المنصة', 'ticket.created': 'إنشاء استفسار', 'ticket.replied': 'الرد على استفسار', 'admin.export': 'تصدير البيانات التشغيلية',
}
const nav = [
  { id: 'overview', label: 'نظرة عامة', icon: LayoutDashboard },
  { id: 'stores', label: 'المتاجر', icon: StoreIcon },
  { id: 'couriers', label: 'شركات التوصيل', icon: Truck },
  { id: 'products', label: 'المنتجات والمراجعة', icon: Package },
  { id: 'orders', label: 'الطلبات', icon: ClipboardList },
  { id: 'users', label: 'الحسابات والدعوات', icon: Users },
  { id: 'support', label: 'الدعم والاستفسارات', icon: Headphones },
  { id: 'settings', label: 'إعدادات المنصة', icon: SettingsIcon },
  { id: 'audit', label: 'سجل النشاط', icon: ShieldCheck },
] as const
const number = (value: number) => new Intl.NumberFormat('ar-JO', { maximumFractionDigits: 2 }).format(value)
const money = (value: number) => `${new Intl.NumberFormat('ar-JO', { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(value)} د.أ`
const date = (value: string) => Number.isNaN(Date.parse(value)) ? 'التاريخ غير متاح' : new Intl.DateTimeFormat('ar-JO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
const endpoint = (id: string) => encodeURIComponent(id)
const splitList = (value: string) => [...new Set(value.split(/[،,\n]/).map(item => item.trim()).filter(Boolean))]
const matches = (query: string, ...values: (string | undefined)[]) => values.join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
const byRecent = <T extends { createdAt: string }>(items: T[]) => [...items].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))

export default function AdminPanel({ state, mutate, onRefresh, onShop, onAccount, onLogout }: AdminPanelProps) {
  const [tab, setTab] = useState<Tab>('overview')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const resolveConfirmation = useRef<((answer: boolean) => void) | null>(null)
  const [inviteResult, setInviteResult] = useState<InviteResult | null>(null)

  useEffect(() => () => { resolveConfirmation.current?.(false) }, [])
  useEffect(() => {
    if (!inviteResult) return
    const invitation = state.admin?.invites.find(invite => invite.id === inviteResult.id)
    if (invitation?.revokedAt || invitation?.usedAt) setInviteResult(null)
  }, [state.admin?.invites, inviteResult])

  async function run(operation: () => Promise<any>, success: string) {
    if (lock.current) return false
    lock.current = true
    setBusy(true)
    setFeedback(null)
    try {
      const result = await operation()
      if (result === false) {
        setFeedback({ text: 'تعذّر حفظ التغيير. بقيت مدخلاتك كما هي؛ راجع رسالة الخطأ وحاول مجددًا.', error: true })
        return false
      }
      setFeedback({ text: success, error: false })
      return result
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : 'تعذّر إتمام العملية. حاول مجددًا.', error: true })
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const act: AdminPanelProps['mutate'] = (path, body, message, method) => run(() => mutate(path, body, message, method), message)
  function confirm(value: Confirmation) {
    if (resolveConfirmation.current) return Promise.resolve(false)
    setConfirmation(value)
    return new Promise<boolean>(resolve => { resolveConfirmation.current = resolve })
  }
  function finishConfirmation(answer: boolean) {
    resolveConfirmation.current?.(answer)
    resolveConfirmation.current = null
    setConfirmation(null)
  }
  async function exportData() {
    const result = await run(async () => {
      const response = await fetch('/api/admin/export', { credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store' })
      if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('تعذّر تنزيل البيانات. حدّث الصفحة وتحقق من تسجيل الدخول.')
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'تعذّر تصدير البيانات.')
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `souqna-operations-${new Date().toISOString().slice(0, 10)}.json`
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      return true
    }, 'تم تجهيز ملف البيانات للتنزيل.')
    if (result !== false) { try { await onRefresh() } catch { /* The download succeeded; a later refresh can reload the audit. */ } }
  }
  if (state.user.role !== 'owner' || !state.admin) return <div className={s.root} dir="rtl"><Empty title="لوحة الإدارة غير متاحة" text="هذه المساحة مخصّصة لحساب مالك المنصة." /><button className={s.secondary} onClick={onShop}>العودة إلى السوق</button></div>
  const pendingProducts = state.products.filter(product => product.status === 'pending').length
  const openTickets = state.tickets.filter(ticket => ticket.status === 'open').length

  return <AdminContext.Provider value={{ state, busy, act, confirm, exportData }}>
    <div className={s.root} dir="rtl">
      <header className={s.header}>
        <div className={s.brand}><span className={s.brandIcon}><ShieldCheck size={25} /></span><div><span className={s.eyebrow}>{state.settings.name} · مساحة المالك</span><h1>إدارة المنصة</h1></div></div>
        <div className={s.actions}>
          {onAccount && <button type="button" className={s.secondary} disabled={busy} onClick={onAccount}><User size={16} />حسابي</button>}
          <button type="button" className={s.secondary} disabled={busy} onClick={() => run(async () => { await onRefresh(); return true }, 'تم تحديث البيانات.')}><RefreshCw size={16} />تحديث</button>
          <button type="button" className={s.primary} disabled={busy} onClick={onShop}>إدارة المنتجات<ArrowLeft size={16} /></button>
          {onLogout && <button type="button" className={s.dangerText} disabled={busy} onClick={() => onLogout()}><LogOut size={16} />تسجيل الخروج</button>}
        </div>
      </header>
      <div className={s.prelaunch}><span className={s.dot} /><span>{state.settings.notice || 'نسخة التجهيز الخاصة'}</span><span className={s.prelaunchLabel}>وصول خاص</span></div>
      <div className={s.layout}>
        <aside className={s.sidebar}>
          <div className={s.owner}><span className={s.ownerAvatar}>{state.user.name.trim().slice(0, 1)}</span><div><strong>{state.user.name}</strong><small>مالك المنصة</small></div></div>
          <nav aria-label="أقسام إدارة المنصة" className={s.navigation}>{nav.map(item => <button type="button" key={item.id} aria-current={tab === item.id ? 'page' : undefined} className={tab === item.id ? s.navActive : ''} disabled={busy} onClick={() => setTab(item.id)}><item.icon size={18} /><span>{item.label}</span>{item.id === 'products' && pendingProducts > 0 ? <b>{number(pendingProducts)}</b> : item.id === 'support' && openTickets > 0 ? <b>{number(openTickets)}</b> : null}</button>)}</nav>
          <p className={s.sidebarNote}>طلبات مرحلة التجهيز؛ لا مدفوعات أو شحنات فعلية من المنصة.</p>
        </aside>
        <section className={s.content} aria-label="محتوى إدارة المنصة" aria-busy={busy}>
          {feedback && <div role={feedback.error ? 'alert' : 'status'} className={feedback.error ? s.errorBanner : s.successBanner}><span>{feedback.text}</span><button aria-label="إغلاق الرسالة" onClick={() => setFeedback(null)}><X size={16} /></button></div>}
          {inviteResult && <InvitationResult invite={inviteResult} onClose={() => setInviteResult(null)} />}
          <div hidden={tab !== 'overview'}><Overview onNavigate={setTab} /></div>
          <div hidden={tab !== 'stores'}><Stores /></div>
          <div hidden={tab !== 'couriers'}><Couriers /></div>
          <div hidden={tab !== 'products'}><Products onManageProducts={onShop} /></div>
          <div hidden={tab !== 'orders'}><Orders /></div>
          <div hidden={tab !== 'users'}><Accounts hasInviteResult={!!inviteResult} onInvite={setInviteResult} /></div>
          <div hidden={tab !== 'support'}><Support /></div>
          <div hidden={tab !== 'settings'}><PlatformSettings /></div>
          <div hidden={tab !== 'audit'}><Audit /></div>
        </section>
      </div>
      {confirmation && <ConfirmDialog value={confirmation} onFinish={finishConfirmation} />}
    </div>
  </AdminContext.Provider>
}

function Heading({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return <div className={s.heading}><div><h2>{title}</h2><p>{text}</p></div>{children}</div>
}
function Empty({ title, text }: { title: string; text: string }) {
  return <div className={s.empty}><span><Package size={26} /></span><h3>{title}</h3><p>{text}</p></div>
}
function Badge({ value, label }: { value: string; label?: string }) {
  const tone = ['suspended', 'rejected', 'cancelled', 'revoked'].includes(value) ? s.badgeDanger : ['pending', 'requested', 'open'].includes(value) ? s.badgePending : ['draft', 'archived', 'closed', 'expired'].includes(value) ? s.badgeMuted : s.badgeGood
  return <span className={`${s.badge} ${tone}`}>{label || statuses[value] || value}</span>
}
function ErrorText({ children }: { children: ReactNode }) { return children ? <p className={s.fieldError} role="alert">{children}</p> : null }
function SearchInput({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return <label className={s.search}><Search size={17} /><input type="search" aria-label={label} placeholder={label} value={value} onChange={event => onChange(event.target.value)} /></label>
}
function ConfirmDialog({ value, onFinish }: { value: Confirmation; onFinish: (answer: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => { ref.current?.showModal(); cancel.current?.focus() }, [])
  return <dialog ref={ref} className={s.dialog} aria-labelledby="admin-confirm-title" aria-describedby="admin-confirm-text" onCancel={event => { event.preventDefault(); onFinish(false) }}><span className={s.confirmIcon}><ShieldCheck size={25} /></span><h2 id="admin-confirm-title">{value.title}</h2><p id="admin-confirm-text">{value.text}</p><div className={s.actions}><button className={s.danger} onClick={() => onFinish(true)}>{value.action}</button><button ref={cancel} className={s.secondary} onClick={() => onFinish(false)}>تراجع</button></div></dialog>
}

function Overview({ onNavigate }: { onNavigate: (tab: Tab) => void }) {
  const { state } = useAdmin()
  const pending = state.products.filter(product => product.status === 'pending').length
  const newOrders = state.orders.filter(order => order.status === 'requested').length
  const openTickets = state.tickets.filter(ticket => ticket.status === 'open').length
  const metrics = [
    { tab: 'stores' as Tab, title: 'المتاجر', value: state.stores.length, detail: `${number(state.stores.filter(store => store.status === 'active').length)} متجر نشط`, icon: StoreIcon },
    { tab: 'products' as Tab, title: 'المنتجات', value: state.products.length, detail: `${number(state.products.filter(product => product.status === 'published').length)} منتج منشور`, icon: Package },
    { tab: 'orders' as Tab, title: 'الطلبات', value: state.orders.length, detail: 'جميع طلبات مرحلة التجهيز', icon: ClipboardList },
    { tab: 'users' as Tab, title: 'الحسابات', value: state.admin!.users.length, detail: `${number(state.admin!.users.filter(user => user.active).length)} حساب نشط`, icon: Users },
  ]
  return <><Heading title="أهلًا بك في لوحة الإدارة" text="متابعة واحدة للمتاجر والطلبات وكل ما يحتاج انتباهك." /><div className={s.metrics}>{metrics.map(item => <button key={item.tab} onClick={() => onNavigate(item.tab)} className={s.metric}><span className={s.metricTop}>{item.title}<item.icon size={18} /></span><strong>{number(item.value)}</strong><small>{item.detail}</small></button>)}</div>{!!state.priceAlerts?.length && <section className={s.panel}><div className={s.panelHeading}><h3>تنبيهات تعديل الأسعار</h3><span className={s.eyebrow}>{number(state.priceAlerts.length)} تنبيه</span></div>{state.priceAlerts.slice(0, 6).map(alert => <div className={s.summaryRow} key={alert.id}><div><strong>{alert.productName}</strong><small>{money(alert.oldPrice)} ← {money(alert.newPrice)} · بواسطة {alert.actorName} · {date(alert.createdAt)}</small></div></div>)}</section>}<div className={s.overviewGrid}><section className={s.panel}><div className={s.panelHeading}><h3>بانتظار متابعتك</h3><span className={s.eyebrow}>من البيانات الحالية</span></div>{[{ tab: 'products' as Tab, label: 'منتجات تحتاج مراجعة', count: pending }, { tab: 'orders' as Tab, label: 'طلبات جديدة', count: newOrders }, { tab: 'support' as Tab, label: 'استفسارات مفتوحة', count: openTickets }].map(item => <button className={s.queueRow} key={item.tab} onClick={() => onNavigate(item.tab)}><span>{item.label}</span><b>{number(item.count)}</b><ChevronLeft size={16} /></button>)}</section><section className={s.preparationCard}><ShieldCheck size={27} /><h3>جهّز السوق خطوة بخطوة</h3><p>أضف متجرًا أو شركة توصيل، ثم أنشئ رابط دعوة للحساب المسؤول. راجع المنتجات قبل ظهورها في السوق.</p><button className={s.textButton} onClick={() => onNavigate('users')}>إدارة الدعوات<ArrowLeft size={16} /></button></section></div><section className={s.panel}><div className={s.panelHeading}><h3>أحدث الطلبات</h3><button className={s.textButton} onClick={() => onNavigate('orders')}>كل الطلبات<ArrowLeft size={15} /></button></div>{state.orders.length ? byRecent(state.orders).slice(0, 4).map(order => <div className={s.summaryRow} key={order.id}><div><strong>{order.productName || order.courierName || order.reference}</strong><small>{order.reference} · {date(order.createdAt)}</small></div><Badge value={order.status} /></div>) : <Empty title="لا توجد طلبات بعد" text="ستظهر هنا الطلبات التي ينشئها المشاركون في النسخة الخاصة." />}</section></>
}

function CityPicker({ selected, onChange, legend }: { selected: string[]; onChange: (value: string[]) => void; legend: string }) {
  return <fieldset className={s.cityPicker}><legend>{legend}</legend><div>{[...new Set([...cities, ...selected])].map(city => <label key={city}><input type="checkbox" checked={selected.includes(city)} onChange={event => onChange(event.target.checked ? [...selected, city] : selected.filter(value => value !== city))} />{city}</label>)}</div></fieldset>
}
function Stores() {
  const { state, busy, act, confirm } = useAdmin()
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState<Store | 'new' | null>(null)
  const stores = state.stores.filter(store => matches(query, store.name, store.city, store.description))
  async function toggle(store: Store) {
    if (store.status === 'active' && !await confirm({ title: `إيقاف ${store.name}؟`, text: 'ستُخفى منتجات المتجر وتتوقف الطلبات الجديدة وتعديلات التاجر. تبقى الطلبات السابقة محفوظة.', action: 'تأكيد إيقاف المتجر' })) return
    await act(`admin/stores/${endpoint(store.id)}`, { status: store.status === 'active' ? 'suspended' : 'active' }, store.status === 'active' ? 'تم إيقاف المتجر.' : 'أُعيد تفعيل المتجر.', 'PATCH')
  }
  return <><Heading title="المتاجر" text="بيانات المتاجر، نطاق التوصيل ونسبة عمولة المنصة."><button className={s.primary} disabled={busy || !!editor} onClick={() => setEditor('new')}><Plus size={16} />إضافة متجر</button></Heading>{editor && <StoreEditor key={editor === 'new' ? 'new' : editor.id} store={editor === 'new' ? undefined : editor} onClose={() => setEditor(null)} />}<div className={s.toolbar}><SearchInput value={query} onChange={setQuery} label="ابحث عن متجر أو محافظة" /><span className={s.small}>{number(stores.length)} متجر</span></div>{stores.length ? <div className={s.cardGrid}>{stores.map(store => <article className={s.entityCard} key={store.id}><div className={s.entityHeading}><span className={s.entityIcon}><StoreIcon size={23} /></span><div><h3>{store.name}</h3><p>{store.city} · {categories[store.category] || store.category}</p></div><Badge value={store.status} /></div><p className={s.description}>{store.description}</p><dl className={s.details}><div><dt>التوصيل إلى</dt><dd>{store.deliveryCities.join('، ') || 'لم يُحدد'}</dd></div><div><dt>وقت الاستجابة</dt><dd>{store.responseTime || 'لم يُحدد'}</dd></div><div><dt>عمولة المنصة</dt><dd>{number(store.commissionBps / 100)}٪</dd></div></dl><div className={s.cardActions}><button className={s.secondary} disabled={busy || !!editor} onClick={() => setEditor(store)}>تعديل البيانات</button><button className={store.status === 'active' ? s.dangerText : s.textButton} disabled={busy} onClick={() => toggle(store)}>{store.status === 'active' ? 'إيقاف المتجر' : 'إعادة التفعيل'}</button></div></article>)}</div> : <Empty title={query ? 'لا توجد متاجر تطابق البحث' : 'ابدأ بإضافة أول متجر'} text={query ? 'جرّب اسمًا أو محافظة أخرى.' : 'بعد حفظ المتجر، أنشئ دعوة للتاجر من قسم الحسابات والدعوات.'} />}</>
}
function StoreEditor({ store, onClose }: { store?: Store; onClose: () => void }) {
  const { state, busy, act } = useAdmin()
  const [deliveryCities, setDeliveryCities] = useState(store?.deliveryCities || [])
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    if (!deliveryCities.length) { setError('اختر محافظة واحدة على الأقل للتوصيل.'); return }
    const name = String(form.get('name')).trim()
    const description = String(form.get('description')).trim()
    const responseTime = String(form.get('responseTime')).trim()
    if (name.length < 2 || responseTime.length < 1) { setError('تحقق من الاسم ووقت الاستجابة؛ لا تكفي المسافات وحدها.'); return }
    const commissionBps = Math.round(Number(form.get('commission')) * 100)
    if (!Number.isFinite(commissionBps) || commissionBps < 0 || commissionBps > 10000) { setError('أدخل نسبة عمولة بين 0 و100.'); return }
    const payload = { name, city: form.get('city'), category: form.get('category'), description, responseTime, deliveryCities, commissionBps, ...(!store ? { status: 'active' } : {}) }
    if (await act(store ? `admin/stores/${endpoint(store.id)}` : 'admin/stores', payload, store ? 'تم حفظ بيانات المتجر.' : 'تم إنشاء المتجر.', store ? 'PATCH' : 'POST') !== false) onClose()
    else setError('لم تُحفظ بيانات المتجر. صحّح المشكلة الموضّحة وحاول مجددًا.')
  }
  return <section className={s.editor}><div className={s.panelHeading}><h3>{store ? `تعديل ${store.name}` : 'متجر جديد'}</h3><button className={s.iconButton} disabled={busy} onClick={onClose} aria-label="إغلاق نموذج المتجر"><X size={18} /></button></div><form className={s.form} onSubmit={submit}><div className={s.formGrid}><label>اسم المتجر<input autoFocus name="name" defaultValue={store?.name} required minLength={2} maxLength={100} /></label><label>المحافظة<select name="city" defaultValue={store?.city || cities[0]}>{[...new Set([...cities, ...(store ? [store.city] : [])])].map(city => <option key={city}>{city}</option>)}</select></label><label>القسم<select name="category" defaultValue={store?.category || 'food'}>{Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label><label>العمولة ٪<input name="commission" type="number" min="0" max="100" step="0.01" required defaultValue={(store?.commissionBps ?? state.settings.commissionBps) / 100} /></label></div><label>وصف المتجر<textarea name="description" rows={3} maxLength={2000} defaultValue={store?.description} /></label><label>وقت الاستجابة المتوقع<input name="responseTime" required minLength={1} maxLength={100} placeholder="مثلًا: خلال يوم عمل" defaultValue={store?.responseTime} /></label><CityPicker selected={deliveryCities} onChange={setDeliveryCities} legend="المحافظات المشمولة بالتوصيل" /><ErrorText>{error}</ErrorText><div className={s.actions}><button type="submit" className={s.primary} disabled={busy}><Check size={16} />{busy ? 'جارٍ الحفظ…' : 'حفظ المتجر'}</button><button type="button" className={s.secondary} disabled={busy} onClick={onClose}>إلغاء</button></div></form></section>
}

function Couriers() {
  const { state, busy, act, confirm } = useAdmin()
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState<Courier | 'new' | null>(null)
  const couriers = state.couriers.filter(courier => matches(query, courier.name, ...courier.cities))
  async function toggle(courier: Courier) {
    if (courier.status === 'active' && !await confirm({ title: `إيقاف ${courier.name}؟`, text: 'ستُخفى الشركة من خيارات التوصيل وتتوقف الطلبات الجديدة لها. تبقى الطلبات السابقة محفوظة.', action: 'تأكيد إيقاف الشركة' })) return
    await act(`admin/couriers/${endpoint(courier.id)}`, { status: courier.status === 'active' ? 'suspended' : 'active' }, courier.status === 'active' ? 'تم إيقاف شركة التوصيل.' : 'أُعيد تفعيل شركة التوصيل.', 'PATCH')
  }
  return <><Heading title="شركات التوصيل" text="الخدمات المتاحة والمحافظات المغطاة والأسعار التقديرية."><button className={s.primary} disabled={busy || !!editor} onClick={() => setEditor('new')}><Plus size={16} />إضافة شركة</button></Heading>{editor && <CourierEditor key={editor === 'new' ? 'new' : editor.id} courier={editor === 'new' ? undefined : editor} onClose={() => setEditor(null)} />}<div className={s.toolbar}><SearchInput value={query} onChange={setQuery} label="ابحث عن شركة أو محافظة" /><span className={s.small}>{number(couriers.length)} شركة</span></div>{couriers.length ? <div className={s.cardGrid}>{couriers.map(courier => <article className={s.entityCard} key={courier.id}><div className={s.entityHeading}><span className={s.entityIcon}><Truck size={23} /></span><div><h3>{courier.name}</h3><p>يبدأ من {money(courier.basePrice)}</p></div><Badge value={courier.status} /></div><p className={s.description}>{courier.description}</p><dl className={s.details}><div><dt>التغطية</dt><dd>{courier.cities.join('، ')}</dd></div><div><dt>أنواع الطرود</dt><dd>{courier.types.join('، ')}</dd></div><div><dt>المدة المتوقعة</dt><dd>{courier.eta}</dd></div></dl><div className={s.cardActions}><button className={s.secondary} disabled={busy || !!editor} onClick={() => setEditor(courier)}>تعديل البيانات</button><button className={courier.status === 'active' ? s.dangerText : s.textButton} disabled={busy} onClick={() => toggle(courier)}>{courier.status === 'active' ? 'إيقاف الشركة' : 'إعادة التفعيل'}</button></div></article>)}</div> : <Empty title={query ? 'لا توجد شركات تطابق البحث' : 'لا توجد شركات توصيل بعد'} text={query ? 'جرّب اسمًا أو محافظة أخرى.' : 'أضف الشركة ثم أنشئ رابط دعوة لحسابها المسؤول.'} />}</>
}
function CourierEditor({ courier, onClose }: { courier?: Courier; onClose: () => void }) {
  const { busy, act } = useAdmin()
  const [coverage, setCoverage] = useState(courier?.cities || [])
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    const types = splitList(String(form.get('types')))
    const name = String(form.get('name')).trim()
    const description = String(form.get('description')).trim()
    const eta = String(form.get('eta')).trim()
    const basePrice = Number(form.get('basePrice'))
    if (!coverage.length) { setError('اختر محافظة واحدة على الأقل لتغطية الشركة.'); return }
    if (!types.length || types.length > 40 || types.some(type => type.length > 100)) { setError('أدخل من نوع واحد إلى 40 نوعًا من الطرود؛ اسم كل نوع بحد أقصى 100 حرف.'); return }
    if (name.length < 2 || eta.length < 1) { setError('أكمل الاسم ومدة التوصيل دون الاكتفاء بالمسافات.'); return }
    if (!Number.isFinite(basePrice) || basePrice < 0 || basePrice > 100000) { setError('أدخل سعرًا تقديريًا صالحًا.'); return }
    const payload = { name, description, cities: coverage, types, eta, basePrice, ...(!courier ? { status: 'active' } : {}) }
    if (await act(courier ? `admin/couriers/${endpoint(courier.id)}` : 'admin/couriers', payload, courier ? 'تم حفظ بيانات شركة التوصيل.' : 'تم إنشاء شركة التوصيل.', courier ? 'PATCH' : 'POST') !== false) onClose()
    else setError('لم تُحفظ بيانات الشركة. بقيت المدخلات متاحة للمراجعة.')
  }
  return <section className={s.editor}><div className={s.panelHeading}><h3>{courier ? `تعديل ${courier.name}` : 'شركة توصيل جديدة'}</h3><button className={s.iconButton} disabled={busy} onClick={onClose} aria-label="إغلاق نموذج شركة التوصيل"><X size={18} /></button></div><form className={s.form} onSubmit={submit}><label>اسم الشركة<input autoFocus name="name" required minLength={2} maxLength={100} defaultValue={courier?.name} /></label><label>وصف الخدمة<textarea name="description" maxLength={2000} rows={3} defaultValue={courier?.description} /></label><div className={s.formGrid}><label>السعر المبدئي بالدينار<input type="number" name="basePrice" required min="0" max="100000" step="0.001" defaultValue={courier?.basePrice} /></label><label>مدة التوصيل المتوقعة<input name="eta" required minLength={1} maxLength={100} placeholder="مثلًا: من يوم إلى يومين" defaultValue={courier?.eta} /></label></div><label>أنواع الطرود<small>افصل الأنواع بفاصلة؛ مثلًا: ملابس، أغذية جافة</small><input name="types" required maxLength={4000} defaultValue={courier?.types.join('، ')} /></label><CityPicker selected={coverage} onChange={setCoverage} legend="المحافظات التي تغطيها الشركة" /><ErrorText>{error}</ErrorText><div className={s.actions}><button type="submit" className={s.primary} disabled={busy}><Check size={16} />{busy ? 'جارٍ الحفظ…' : 'حفظ الشركة'}</button><button type="button" className={s.secondary} disabled={busy} onClick={onClose}>إلغاء</button></div></form></section>
}

function Products({ onManageProducts }: { onManageProducts: () => void }) {
  const { state, busy } = useAdmin()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('pending')
  const products = state.products.filter(product => (!status || product.status === status) && matches(query, product.name, state.stores.find(store => store.id === product.storeId)?.name))
  return <><Heading title="المنتجات والمراجعة" text="راجع وصف المنتج وصورته، ثم اعتمد نشره أو أعده للتاجر مع ملاحظة أو احذفه."><button className={s.primary} disabled={busy} onClick={onManageProducts}><Plus size={16} />إدارة المنتجات</button></Heading><div className={s.toolbar}><SearchInput value={query} onChange={setQuery} label="ابحث عن منتج أو متجر" /><label className={s.filterLabel}>الحالة<select value={status} onChange={event => setStatus(event.target.value)}><option value="">كل الحالات</option>{['pending', 'published', 'draft', 'rejected', 'archived'].map(value => <option value={value} key={value}>{statuses[value]}</option>)}</select></label></div>{products.length ? <div className={s.stack}>{products.map(product => <ProductReview key={product.id} product={product} />)}</div> : <Empty title={status === 'pending' && !query ? 'لا توجد منتجات تنتظر المراجعة' : 'لا توجد منتجات مطابقة'} text="تظهر المنتجات هنا بعد أن يحفظها التاجر. يمكنك تغيير الحالة للاطلاع على بقية المنتجات." />}</>
}
function ProductReview({ product }: { product: Product }) {
  const { state, busy, act, confirm } = useAdmin()
  const store = state.stores.find(value => value.id === product.storeId)
  const [note, setNote] = useState('')
  const [deleteReason, setDeleteReason] = useState('')
  const [error, setError] = useState('')
  const [stock, setStock] = useState(String(product.stock))
  const previousStock = useRef(product.stock)
  useEffect(() => {
    const previous = previousStock.current
    setStock(current => current === String(previous) ? String(product.stock) : current)
    previousStock.current = product.stock
  }, [product.stock])
  async function review(decision: 'approve' | 'reject') {
    setError('')
    if (decision === 'reject') {
      if (note.trim().length < 3) { setError('أضف سببًا واضحًا للرفض من ثلاثة أحرف على الأقل.'); return }
      if (!await confirm({ title: `رفض نشر «${product.name}»؟`, text: 'سيبقى المنتج غير منشور، وسيتمكن التاجر من قراءة سبب الرفض وتعديل المنتج.', action: 'تأكيد رفض المنتج' })) return
    }
    if (await act(`products/${endpoint(product.id)}/review`, { decision, note: note.trim() }, decision === 'approve' ? 'تم اعتماد المنتج ونشره.' : 'تم رفض المنتج مع حفظ الملاحظة.') !== false) setNote('')
    else setError('تعذّر تسجيل قرار المراجعة. بقيت ملاحظتك محفوظة في النموذج.')
  }
  async function saveInventory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!Number.isInteger(Number(stock)) || Number(stock) < 0 || Number(stock) > 1000000) { setError('تحقق من الكمية؛ المخزون يجب أن يكون عددًا صحيحًا.'); return }
    if (await act(`products/${endpoint(product.id)}`, { stock: Number(stock) }, 'تم تحديث المخزون.', 'PATCH') === false) setError('لم يُحفظ المخزون. راجع المدخلات وحاول مجددًا.')
  }
  async function archive() {
    if (!await confirm({ title: `أرشفة «${product.name}»؟`, text: 'سيُزال المنتج من العرض مع الاحتفاظ ببياناته والطلبات السابقة.', action: 'تأكيد الأرشفة' })) return
    await act(`products/${endpoint(product.id)}`, { status: 'archived' }, 'تمت أرشفة المنتج.', 'PATCH')
  }
  async function removeProduct() {
    setError('')
    const reasonText = deleteReason.trim()
    const baseText = 'إذا كان المنتج مرتبطًا بطلبات سابقة فسيتم أرشفته وتصفير مخزونه بدل حذفه نهائيًا.'
    if (!await confirm({
      title: `تأكيد حذف «${product.name}»؟`,
      text: reasonText ? `${baseText} سبب الحذف: ${reasonText}` : baseText,
      action: 'تأكيد الحذف',
    })) return
    if (await act(`products/${endpoint(product.id)}`, { reason: reasonText || undefined }, 'تم معالجة طلب حذف المنتج.', 'DELETE') !== false) {
      setDeleteReason('')
    } else {
      setError('تعذّر حذف المنتج. راجع الصلاحيات أو حاول مجددًا.')
    }
  }
  return <article className={s.productCard}><div className={s.productTop}><img src={product.image} alt={product.name} loading="lazy" /><div className={s.productTitle}><div className={s.rowBetween}><h3>{product.name}</h3><Badge value={product.status} /></div><p>{store?.name || 'المتجر غير متاح'} · {categories[product.category] || product.category}</p><strong>{money(product.price)}</strong><small>السعر محصور بالتاجر · المخزون: {number(product.stock)}</small></div></div><p className={s.description}>{product.description}</p><details className={s.disclosure}><summary>المواصفات والخيارات<ChevronLeft size={15} /></summary><dl className={s.details}>{Object.entries(product.specs).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}<div><dt>الخيارات</dt><dd>{product.variants.join('، ') || 'لا توجد خيارات'}</dd></div></dl></details>{product.reviewNote && <p className={s.inlineNote}>ملاحظة المراجعة: {product.reviewNote}</p>}{product.status === 'pending' && <div className={s.reviewArea}><label>ملاحظة للتاجر<small>مطلوبة عند الرفض</small><textarea rows={2} maxLength={1000} value={note} onChange={event => setNote(event.target.value)} /></label>{store?.status !== 'active' && <p className={s.fieldError}>يجب تفعيل المتجر قبل نشر هذا المنتج.</p>}<div className={s.actions}><button className={s.primary} disabled={busy || store?.status !== 'active'} onClick={() => review('approve')}><Check size={16} />اعتماد ونشر</button><button className={s.dangerOutline} disabled={busy} onClick={() => review('reject')}>رفض مع ملاحظة</button></div></div>}<details className={s.disclosure}><summary>إدارة المخزون والأرشفة والحذف<ChevronLeft size={15} /></summary><form className={`${s.form} ${s.inventoryForm}`} onSubmit={saveInventory}><label>المخزون<input type="number" min="0" max="1000000" step="1" required value={stock} onChange={event => setStock(event.target.value)} /></label><button className={s.secondary} type="submit" disabled={busy}>حفظ التعديل</button></form><div className={s.form}><label>سبب الحذف <small>اختياري</small><input type="text" maxLength={500} placeholder="اكتب سبب الحذف إن رغبت (اختياري)" value={deleteReason} onChange={event => setDeleteReason(event.target.value)} /></label><div className={s.actions}>{product.status !== 'archived' && <button className={s.secondary} type="button" disabled={busy} onClick={archive}>أرشفة المنتج</button>}<button className={s.dangerText} type="button" disabled={busy} onClick={removeProduct}><Trash2 size={15} />حذف المنتج</button></div></div></details><ErrorText>{error}</ErrorText></article>
}

function Orders() {
  const { state } = useAdmin()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [kind, setKind] = useState('')
  const orders = byRecent(state.orders).filter(order => (!status || order.status === status) && (!kind || order.kind === kind) && matches(query, order.reference, order.customerName, order.productName, order.courierName, order.storeName))
  return <><Heading title="الطلبات" text="متابعة الطلبات وتحديث مراحلها. المبالغ المعروضة تقديرات وليست تحصيلات مالية." /><div className={s.toolbar}><SearchInput value={query} onChange={setQuery} label="رقم الطلب، العميل أو المنتج" /><label className={s.filterLabel}>الحالة<select value={status} onChange={event => setStatus(event.target.value)}><option value="">كل الحالات</option>{['requested', 'accepted', 'preparing', 'ready', 'in_transit', 'delivered', 'cancelled'].map(value => <option value={value} key={value}>{statuses[value]}</option>)}</select></label><label className={s.filterLabel}>النوع<select value={kind} onChange={event => setKind(event.target.value)}><option value="">كل الطلبات</option><option value="purchase">شراء منتج</option><option value="sourcing">طلب توفير</option><option value="delivery">عرض توصيل</option></select></label></div>{orders.length ? <div className={s.stack}>{orders.map(order => <OrderRow order={order} key={order.id} />)}</div> : <Empty title="لا توجد طلبات مطابقة" text="تظهر طلبات المشاركين هنا، ويمكن تصفيتها بحسب النوع والحالة." />}</>
}
function OrderRow({ order }: { order: Order }) {
  const { state, busy, act, confirm } = useAdmin()
  const next: Record<string, string> = { requested: 'accepted', accepted: 'preparing', preparing: 'ready', ready: 'in_transit', in_transit: 'delivered' }
  const nextStatus = order.kind === 'sourcing' && order.status === 'accepted' ? undefined : next[order.status]
  const nextLabel: Record<string, string> = { accepted: 'قبول الطلب', preparing: 'بدء التجهيز', ready: 'تحديد كجاهز', in_transit: 'تحديث إلى قيد التوصيل', delivered: 'تحديد كمكتمل' }
  async function cancel() {
    if (!await confirm({ title: `إلغاء الطلب ${order.reference}؟`, text: 'سيُسجّل الإلغاء في تاريخ الطلب، ويُعاد المخزون المحجوز لهذا الطلب إن وُجد.', action: 'تأكيد إلغاء الطلب' })) return
    await act(`orders/${endpoint(order.id)}/status`, { status: 'cancelled' }, 'تم إلغاء الطلب.')
  }
  return <article className={s.orderCard}><div className={s.orderHeader}><div><strong dir="ltr">{order.reference}</strong><small>{order.kind === 'delivery' ? 'عرض توصيل' : order.kind === 'sourcing' ? 'طلب توفير' : 'شراء منتج'} · {date(order.createdAt)}</small></div><Badge value={order.status} label={order.kind === 'sourcing' && order.status === 'accepted' ? 'قيد دراسة التوفير' : undefined} /></div><div className={s.orderBody}><div className={s.entityIcon}>{order.kind === 'delivery' ? <Truck size={25} /> : <Package size={25} />}</div><div><h3>{order.productName || order.courierName || 'طلب توصيل'}</h3><p>{order.kind === 'delivery' ? `${order.fromCity || '—'} ← ${order.toCity || '—'} · ${order.parcelType || ''}` : [order.variant, order.quantity === undefined ? '' : `الكمية ${number(order.quantity)}`, order.city].filter(Boolean).join(' · ')}</p><small>العميل: {order.customerName || 'غير متاح'}{order.storeId ? ` · المتجر: ${order.storeName || state.stores.find(store => store.id === order.storeId)?.name || 'غير متاح'}` : ''}</small></div><div className={s.orderAmount}><strong>{typeof order.total === 'number' ? money(order.total) : 'غير متاح'}</strong><small>{order.kind === 'delivery' ? 'تقدير عرض التوصيل' : 'قيمة المنتجات'}</small></div></div>{order.note && <p className={s.inlineNote}>ملاحظة الطلب: {order.note}</p>}{typeof order.commissionEstimate === 'number' && <p className={s.small}>عمولة تقديرية: {money(order.commissionEstimate)}{typeof order.commissionBps === 'number' ? ` (${number(order.commissionBps / 100)}٪)` : ''} · بحسب بيانات الطلب عند إنشائه</p>}<details className={s.disclosure}><summary>تاريخ الطلب<ChevronLeft size={15} /></summary><ol className={s.timeline}>{order.history.map((item, index) => <li key={`${item.at}-${index}`}><strong>{statuses[item.status] || item.status}</strong><small>{date(item.at)} · {roles[item.actor] || item.actor}</small></li>)}</ol></details>{(nextStatus || ['requested', 'accepted', 'preparing', 'ready'].includes(order.status)) && <div className={s.cardActions}>{nextStatus && <button className={s.primary} disabled={busy} onClick={() => act(`orders/${endpoint(order.id)}/status`, { status: nextStatus }, 'تم تحديث حالة الطلب.')}>{order.kind === 'sourcing' && nextStatus === 'accepted' ? 'بدء دراسة التوفير' : nextLabel[nextStatus]}<ArrowLeft size={15} /></button>}{['requested', 'accepted', 'preparing', 'ready'].includes(order.status) && <button className={s.dangerText} disabled={busy} onClick={cancel}>إلغاء الطلب</button>}</div>}</article>
}

function Accounts({ hasInviteResult, onInvite }: { hasInviteResult: boolean; onInvite: (invite: InviteResult) => void }) {
  const { state, busy, act, confirm } = useAdmin()
  const [query, setQuery] = useState('')
  const users = state.admin!.users.filter(user => matches(query, user.name, user.email, roles[user.role]))
  async function toggle(user: State['user']) {
    if (user.active && !await confirm({ title: `إيقاف حساب ${user.name}؟`, text: 'ستُلغى جلسات هذا الحساب فورًا ولن يتمكن من تسجيل الدخول حتى تعيد تفعيله. تبقى بياناته وطلباته محفوظة.', action: 'تأكيد إيقاف الحساب' })) return
    await act(`admin/users/${endpoint(user.id)}`, { active: !user.active }, user.active ? 'تم إيقاف الحساب وإلغاء جلساته.' : 'أُعيد تفعيل الحساب.', 'PATCH')
  }
  return <><Heading title="الحسابات والدعوات" text="الدخول بالدعوة أو التسجيل العام. أنشئ دعوة وشاركها مع التاجر أو شركة التوصيل." /><div className={s.accountsGrid}><InvitationForm hasInviteResult={hasInviteResult} onInvite={onInvite} /><section className={s.panel}><div className={s.panelHeading}><h3>الدعوات</h3><span className={s.small}>{number(state.admin!.invites.length)} دعوة</span></div>{state.admin!.invites.length ? <div className={s.inviteList}>{state.admin!.invites.map(invite => <InviteRow key={invite.id} invite={invite} />)}</div> : <Empty title="لم تُنشأ دعوات بعد" text="لن يُرسل بريد إلكتروني تلقائيًا؛ سيظهر لك رابط الدعوة بعد إنشائه." />}</section></div><section className={s.panel}><div className={s.panelHeading}><h3>الحسابات المسجّلة</h3><span className={s.small}>{number(users.length)} حساب</span></div><SearchInput value={query} onChange={setQuery} label="ابحث بالاسم أو البريد أو الدور" />{users.length ? <div className={s.userList}>{users.map(user => <div className={s.userRow} key={user.id}><div className={s.userIdentity}><strong>{user.name}</strong><span dir="ltr">{user.email}</span><small>{roles[user.role]}{user.storeId ? ` · ${state.stores.find(store => store.id === user.storeId)?.name || user.storeId}` : user.courierId ? ` · ${state.couriers.find(courier => courier.id === user.courierId)?.name || user.courierId}` : ''}</small></div><Badge value={user.active ? 'active' : 'suspended'} />{user.role === 'owner' ? <span className={s.small}>حساب المالك</span> : <button className={user.active ? s.dangerText : s.textButton} disabled={busy} onClick={() => toggle(user)}>{user.active ? 'إيقاف الحساب' : 'إعادة التفعيل'}</button>}</div>)}</div> : <Empty title="لا توجد حسابات مطابقة" text="جرّب البحث باسم آخر أو عنوان بريد إلكتروني." />}</section></>
}
function InvitationForm({ hasInviteResult, onInvite }: { hasInviteResult: boolean; onInvite: (invite: InviteResult) => void }) {
  const { state, busy, act } = useAdmin()
  const [role, setRole] = useState('merchant')
  const [email, setEmail] = useState('')
  const [entityId, setEntityId] = useState('')
  const [error, setError] = useState('')
  const entities = role === 'merchant' ? state.stores : role === 'courier' ? state.couriers : []
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const normalizedEmail = email.trim().toLowerCase()
    if (hasInviteResult) { setError('انسخ رابط الدعوة المعروض وأغلقه قبل إنشاء دعوة جديدة.'); return }
    if (role !== 'customer' && !entities.some(entity => entity.id === entityId && entity.status === 'active')) { setError('اختر متجرًا أو شركة توصيل نشطة لهذا الحساب.'); return }
    const result = await act('admin/invites', { email: normalizedEmail, role, ...(role === 'merchant' ? { storeId: entityId } : role === 'courier' ? { courierId: entityId } : {}) }, 'تم إنشاء رابط الدعوة. انسخه قبل إغلاقه.')
    if (result === false) { setError('تعذّر إنشاء الدعوة. راجع البريد وربط الحساب وحاول مجددًا.'); return }
    if (!result?.invite?.url) { setError('أُنشئت الدعوة لكن رابطها غير متاح. ألغِ الدعوة من القائمة ثم أنشئ دعوة جديدة.'); return }
    onInvite({ id: result.invite.id, url: result.invite.url, expiresAt: result.invite.expiresAt, email: normalizedEmail })
    setEmail('')
  }
  return <section className={s.panel}><div className={s.panelHeading}><h3>دعوة حساب جديد</h3><Plus size={18} /></div><form className={s.form} onSubmit={submit}><label>البريد الإلكتروني<input type="email" autoComplete="off" dir="ltr" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} placeholder="name@example.com" /></label><label>نوع الحساب<select value={role} onChange={event => { setRole(event.target.value); setEntityId('') }}><option value="merchant">تاجر</option><option value="courier">شركة توصيل</option><option value="customer">عميل</option></select></label>{role !== 'customer' && <label>{role === 'merchant' ? 'المتجر المرتبط بالحساب' : 'شركة التوصيل المرتبطة بالحساب'}<select required value={entityId} onChange={event => setEntityId(event.target.value)}><option value="">اختر {role === 'merchant' ? 'المتجر' : 'الشركة'}</option>{entities.map(entity => <option key={entity.id} value={entity.id} disabled={entity.status !== 'active'}>{entity.name}{entity.status === 'suspended' ? ' — موقوف' : ''}</option>)}</select>{!entities.some(entity => entity.status === 'active') && <small>أضف {role === 'merchant' ? 'متجرًا نشطًا' : 'شركة نشطة'} أولًا من القسم المخصّص.</small>}</label>}<p className={s.small}>الرابط صالح لسبعة أيام ولمرة استخدام واحدة. لا ترسل المنصة بريدًا إلكترونيًا.</p>{hasInviteResult && <p className={s.inlineNote}>انسخ الرابط المعروض أعلى الصفحة ثم أغلقه لتتمكن من إنشاء دعوة أخرى.</p>}<ErrorText>{error}</ErrorText><button type="submit" className={s.primary} disabled={busy || hasInviteResult}><Plus size={16} />إنشاء رابط دعوة</button></form></section>
}
function InviteRow({ invite }: { invite: Invitation }) {
  const { state, busy, act, confirm } = useAdmin()
  const status = invite.revokedAt ? 'revoked' : invite.usedAt ? 'used' : Date.parse(invite.expiresAt) <= Date.now() ? 'expired' : 'active'
  const label = { revoked: 'ملغاة', used: 'مستخدمة', expired: 'منتهية', active: 'بانتظار القبول' }[status]
  async function revoke() {
    if (!await confirm({ title: 'إلغاء رابط الدعوة؟', text: `لن يعود رابط الدعوة المخصّص إلى ${invite.email} صالحًا لإنشاء حساب.`, action: 'تأكيد إلغاء الدعوة' })) return
    await act(`admin/invites/${endpoint(invite.id)}/revoke`, {}, 'تم إلغاء الدعوة.')
  }
  const entityName = invite.storeId ? state.stores.find(store => store.id === invite.storeId)?.name : invite.courierId ? state.couriers.find(courier => courier.id === invite.courierId)?.name : undefined
  return <div className={s.inviteRow}><div><strong dir="ltr">{invite.email}</strong><small>{roles[invite.role]}{entityName ? ` · ${entityName}` : ''}</small><small>تنتهي: {date(invite.expiresAt)}</small></div><Badge value={status} label={label} />{status === 'active' && <button className={s.dangerText} disabled={busy} onClick={revoke}>إلغاء الدعوة</button>}</div>
}
function InvitationResult({ invite, onClose }: { invite: InviteResult; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState('')
  useEffect(() => { setCopied(false); setCopyError(''); input.current?.focus(); input.current?.select() }, [invite.url])
  async function copy() {
    setCopyError('')
    try { await navigator.clipboard.writeText(invite.url); setCopied(true) }
    catch { input.current?.focus(); input.current?.select(); setCopyError('تعذّر النسخ التلقائي. الرابط محدّد ويمكنك نسخه يدويًا.') }
  }
  return <section className={s.invitationResult} aria-labelledby="invitation-result-title"><div className={s.panelHeading}><h3 id="invitation-result-title"><CheckCircle2 size={20} />رابط الدعوة جاهز</h3></div><p>الدعوة إلى <b dir="ltr">{invite.email}</b>. يظهر الرابط هنا مرة واحدة، ولن تتمكن من استعادته بعد الإغلاق.</p><label>رابط الدعوة الخاص<input ref={input} dir="ltr" type="text" value={invite.url} readOnly onFocus={event => event.currentTarget.select()} /></label><small>صالح حتى {date(invite.expiresAt)}. شاركه فقط مع الشخص المقصود.</small><ErrorText>{copyError}</ErrorText><div className={s.actions}><button className={s.primary} onClick={copy}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'تم النسخ' : 'نسخ الرابط'}</button><button className={s.secondary} onClick={onClose}>إغلاق وإخفاء الرابط</button></div></section>
}

function Support() {
  const { state } = useAdmin()
  const [status, setStatus] = useState('open')
  const [query, setQuery] = useState('')
  const tickets = byRecent(state.tickets).filter(ticket => (!status || ticket.status === status) && matches(query, ticket.subject, ticket.message, ticket.userName))
  return <><Heading title="الدعم والاستفسارات" text="ردودك محفوظة داخل حساب صاحب الاستفسار في المنصة." /><div className={s.toolbar}><SearchInput value={query} onChange={setQuery} label="ابحث في الاستفسارات" /><label className={s.filterLabel}>الحالة<select value={status} onChange={event => setStatus(event.target.value)}><option value="">كل الاستفسارات</option>{['open', 'answered', 'closed'].map(value => <option key={value} value={value}>{statuses[value]}</option>)}</select></label></div>{tickets.length ? <div className={s.stack}>{tickets.map(ticket => <TicketRow ticket={ticket} key={ticket.id} />)}</div> : <Empty title="لا توجد استفسارات مطابقة" text="تظهر استفسارات المشاركين هنا فور تسجيلها في المنصة." />}</>
}
function TicketRow({ ticket }: { ticket: Ticket }) {
  const { state, busy, act } = useAdmin()
  const [reply, setReply] = useState(ticket.reply || '')
  const [status, setStatus] = useState(ticket.status === 'closed' ? 'closed' : 'answered')
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (reply.trim().length < 3) { setError('أدخل ردًا واضحًا من ثلاثة أحرف على الأقل.'); return }
    if (await act(`admin/tickets/${endpoint(ticket.id)}/reply`, { reply: reply.trim(), status }, status === 'closed' ? 'تم حفظ الرد وإغلاق الاستفسار.' : 'تم حفظ الرد لصاحب الاستفسار.') === false) setError('لم يُحفظ الرد. بقي النص في النموذج لتتمكن من المحاولة مجددًا.')
  }
  return <article className={s.panel}><div className={s.panelHeading}><div><h3>{ticket.subject}</h3><small>{ticket.userName || 'مستخدم'} · {date(ticket.createdAt)}</small></div><Badge value={ticket.status} /></div><p className={s.ticketMessage}>{ticket.message}</p>{ticket.productId && <p className={s.small}>المنتج المرتبط: {state.products.find(product => product.id === ticket.productId)?.name || ticket.productId}</p>}{ticket.reply && <div className={s.existingReply}><strong>آخر رد محفوظ</strong><p>{ticket.reply}</p></div>}<form className={s.form} onSubmit={submit}><label>الرد على الاستفسار<textarea required minLength={3} maxLength={3000} rows={4} value={reply} onChange={event => setReply(event.target.value)} /></label><label>حالة الاستفسار بعد الرد<select value={status} onChange={event => setStatus(event.target.value)}><option value="answered">تم الرد — يبقى متاحًا للمتابعة</option><option value="closed">إغلاق الاستفسار</option></select></label><ErrorText>{error}</ErrorText><div className={s.actions}><button className={s.primary} disabled={busy} type="submit"><Check size={16} />حفظ الرد</button></div></form></article>
}

function PlatformSettings() {
  const { state, busy, exportData } = useAdmin()
  return <><Heading title="إعدادات المنصة" text="الهوية الأساسية وبيانات التواصل والعمولة الافتراضية." /><SettingsForm settings={state.settings} /><section className={s.exportCard}><div><h3>تصدير البيانات التشغيلية</h3><p>ملف JSON للبيانات والحسابات التشغيلية، دون كلمات مرور أو رموز جلسات أو روابط دعوات سرية.</p></div><button className={s.secondary} disabled={busy} onClick={exportData}><Download size={17} />تنزيل JSON</button></section></>
}
function SettingsForm({ settings }: { settings: Settings }) {
  const { busy, act } = useAdmin()
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name')).trim()
    const notice = String(form.get('notice')).trim()
    const commissionBps = Math.round(Number(form.get('commission')) * 100)
    if (name.length < 2 || notice.length < 3) { setError('أدخل اسم المنصة ونص التنويه دون الاكتفاء بالمسافات.'); return }
    if (!Number.isFinite(commissionBps) || commissionBps < 0 || commissionBps > 10000) { setError('أدخل نسبة عمولة بين 0 و100.'); return }
    if (await act('admin/settings', { name, supportEmail: String(form.get('supportEmail')).trim(), notice, commissionBps }, 'تم حفظ إعدادات المنصة.', 'PATCH') === false) setError('لم تُحفظ الإعدادات. بقيت مدخلاتك كما هي.')
  }
  return <section className={s.panel}><form className={s.form} onSubmit={submit}><div className={s.formGrid}><label>اسم المنصة<input name="name" required minLength={2} maxLength={80} defaultValue={settings.name} /></label><label>بريد الدعم<small>اختياري</small><input type="email" dir="ltr" name="supportEmail" maxLength={254} defaultValue={settings.supportEmail} /></label></div><label>تنويه النسخة الخاصة<textarea name="notice" required minLength={3} maxLength={500} rows={3} defaultValue={settings.notice} /></label><label>العمولة الافتراضية ٪<input className={s.shortInput} type="number" name="commission" required min="0" max="100" step="0.01" defaultValue={settings.commissionBps / 100} /><small>يمكن ضبط عمولة كل متجر من بياناته. القيم في هذه المرحلة تقديرية، دون تحصيل مالي.</small></label><ErrorText>{error}</ErrorText><div className={s.actions}><button className={s.primary} disabled={busy} type="submit"><Check size={16} />حفظ الإعدادات</button></div></form></section>
}

function Audit() {
  const { state, busy, exportData } = useAdmin()
  const [query, setQuery] = useState('')
  const events = byRecent(state.admin!.audit).filter(event => matches(query, event.action, auditActions[event.action], event.actorName, event.entityId))
  return <><Heading title="سجل النشاط" text="أحدث الأحداث المسجّلة، بحد أقصى 500 حدث، مع الحساب المنفّذ ووقت التغيير."><button className={s.secondary} disabled={busy} onClick={exportData}><Download size={16} />تصدير البيانات</button></Heading><div className={s.toolbar}><SearchInput value={query} onChange={setQuery} label="ابحث بالإجراء أو الحساب أو المعرّف" /><span className={s.small}>{number(events.length)} حدث</span></div>{events.length ? <div className={s.auditTable}><table><thead><tr><th scope="col">الإجراء</th><th scope="col">الحساب</th><th scope="col">السجل المرتبط</th><th scope="col">التاريخ</th></tr></thead><tbody>{events.map(event => <tr key={event.id}><td>{auditActions[event.action] || <code>{event.action}</code>}</td><td>{event.actorName || 'النظام'}</td><td><bdi>{event.entityId || '—'}</bdi></td><td>{date(event.createdAt)}</td></tr>)}</tbody></table></div> : <Empty title="لا توجد أحداث مطابقة" text="ستظهر هنا التغييرات التي يسجلها النظام عند إدارة المنصة." />}</>
}