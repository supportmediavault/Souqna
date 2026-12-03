import { useEffect, useState, type FormEvent } from 'react'
import { ShoppingBag, ShieldCheck, Eye, EyeOff, ArrowLeft, LockKeyhole } from 'lucide-react'
import type { AuthStatus } from './types'
import a from './AuthScreen.module.css'

type Props = { auth: AuthStatus; onAuthenticated: (status: AuthStatus) => void }

export default function AuthScreen({ auth, onAuthenticated }: Props) {
  const [invite, setInvite] = useState<{ email: string; role: string; expiresAt: string } | null>(null)
  const [inviteToken, setInviteToken] = useState('')
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login')
  const [csrf, setCsrf] = useState(auth.csrfToken || '')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const [show, setShow] = useState(false)

  useEffect(() => {
    if (auth.csrfToken) setCsrf(auth.csrfToken)
  }, [auth.csrfToken])

  async function ensureCsrf(forceRefresh = false): Promise<string> {
    if (csrf && !forceRefresh) return csrf
    const r = await fetch('/api/auth/status', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
    const data = await r.json().catch(() => ({}))
    if (data?.csrfToken) {
      setCsrf(data.csrfToken)
      return data.csrfToken
    }
    return ''
  }

  useEffect(() => {
    const token = sessionStorage.getItem('souqna-invite')
    if (token) {
      setInviteToken(token)
      ensureCsrf().then(tokenCsrf =>
        fetch('/api/auth/invite', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': tokenCsrf },
          body: JSON.stringify({ token }),
        })
          .then(async r => {
            const data = await r.json()
            if (!r.ok) throw new Error(data.error || 'الدعوة غير متاحة')
            setInvite(data)
          })
          .catch(e => setError(e.message))
      )
    }
  }, [])

  const setup = auth.setupRequired
  const enrolling = setup || Boolean(invite) || mode === 'register'
  const roleLabels: Record<string, string> = {
    merchant: 'التاجر',
    courier: 'شركة التوصيل',
    customer: 'المستخدم',
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const cleanEmail = String(d.get('email') ?? '').trim().toLowerCase()
    setBusy(true)
    setError('')
    setInfo('')
    try {
      if (!setup && !invite && mode === 'forgot') {
        let tokenCsrf = await ensureCsrf()
        let r = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': tokenCsrf },
          body: JSON.stringify({ email: cleanEmail }),
        })
        if (r.status === 403) {
          tokenCsrf = await ensureCsrf(true)
          r = await fetch('/api/auth/forgot-password', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': tokenCsrf },
            body: JSON.stringify({ email: cleanEmail }),
          })
        }
        const data = await r.json()
        if (!r.ok) throw new Error(data.error || 'تعذّر إرسال طلب الاستعادة.')
        setInfo(data.message || 'تم تسجيل طلب استعادة كلمة المرور.')
        return
      }

      const password = String(d.get('password'))
      if (enrolling && password !== d.get('confirm')) {
        setError('تأكيد كلمة المرور غير مطابق.')
        return
      }
      const path = setup ? 'setup' : invite ? 'accept-invite' : mode === 'register' ? 'register' : 'login'
      const body = setup
        ? { name: String(d.get('name') ?? '').trim(), email: cleanEmail, password }
        : invite
          ? { token: inviteToken, name: String(d.get('name') ?? '').trim(), password }
          : mode === 'register'
            ? { name: String(d.get('name') ?? '').trim(), email: cleanEmail, password }
            : { email: cleanEmail, password }

      let tokenCsrf = await ensureCsrf()
      let r = await fetch('/api/auth/' + path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': tokenCsrf },
        body: JSON.stringify(body),
      })

      if (r.status === 403) {
        tokenCsrf = await ensureCsrf(true)
        r = await fetch('/api/auth/' + path, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': tokenCsrf },
          body: JSON.stringify(body),
        })
      }

      const data = await r.json()
      if (!r.ok) throw new Error(data.error || 'تعذّر تسجيل الدخول.')
      sessionStorage.removeItem('souqna-invite')
      onAuthenticated(data)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className={a.page}>
      <div className={a.brand}>
        <span><ShoppingBag size={29} /></span>
        <strong>سوقنا</strong>
      </div>
      <section className={a.card}>
        <div className={a.icon}><LockKeyhole size={25} /></div>
        <p className={a.eyebrow}>
          {setup
            ? 'إعداد المنصة لأول مرة'
            : invite
              ? 'دعوة إلى ' + (roleLabels[invite.role] || 'المنصة')
              : mode === 'register'
                ? 'حساب جديد'
                : mode === 'forgot'
                  ? 'استعادة الحساب'
                  : 'أهلًا بعودتك'}
        </p>
        <h1>
          {setup
            ? 'أنشئ حسابك كمالك'
            : invite
              ? 'فعّل حسابك'
              : mode === 'register'
                ? 'إنشاء حساب جديد'
                : mode === 'forgot'
                  ? 'نسيت كلمة المرور'
                  : 'تسجيل الدخول'}
        </h1>
        <p className={a.description}>
          {setup
            ? 'هذا الحساب يدير المتاجر والمنتجات والمستخدمين وإعدادات المنصة. اختَر كلمة مرور خاصة فيك.'
            : invite
              ? 'الدعوة مخصّصة للبريد ' + invite.email
              : mode === 'register'
                ? 'أنشئ حسابك لتصفّح المتاجر وإرسال الطلبات وحفظ المفضّلة.'
                : mode === 'forgot'
                  ? 'أدخل بريدك الإلكتروني لتسجيل طلب استعادة كلمة المرور.'
                  : 'ادخل بحسابك للوصول إلى الصلاحيات المخصّصة إلك.'}
        </p>
        <form onSubmit={submit} className={a.form}>
          {enrolling && (
            <label>
              الاسم
              <input name="name" autoComplete="name" minLength={2} maxLength={100} required />
            </label>
          )}
          {!invite && (
            <label>
              البريد الإلكتروني
              <input name="email" type="email" autoComplete="username" dir="ltr" maxLength={254} required />
            </label>
          )}
          {mode !== 'forgot' && (
            <label>
              كلمة المرور
              <div className={a.password}>
                <input
                  name="password"
                  type={show ? 'text' : 'password'}
                  autoComplete={enrolling ? 'new-password' : 'current-password'}
                  dir="ltr"
                  minLength={enrolling ? 12 : 1}
                  maxLength={128}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShow(v => !v)}
                  aria-label={show ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                >
                  {show ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>
          )}
          {enrolling && mode !== 'forgot' && (
            <>
              <small className={a.hint}>12 حرفًا على الأقل. استخدم كلمة مرور مختلفة عن حساباتك الأخرى.</small>
              <label>
                تأكيد كلمة المرور
                <input
                  name="confirm"
                  type={show ? 'text' : 'password'}
                  autoComplete="new-password"
                  dir="ltr"
                  minLength={12}
                  maxLength={128}
                  required
                />
              </label>
            </>
          )}
          {info && <p className={a.hint} role="status">{info}</p>}
          {error && <p className={a.error} role="alert">{error}</p>}
          <button className={a.submit} disabled={busy} type="submit">
            {busy
              ? 'جارٍ التحقق…'
              : setup
                ? 'إنشاء حساب المالك'
                : invite
                  ? 'تفعيل الحساب'
                  : mode === 'register'
                    ? 'إنشاء الحساب'
                    : mode === 'forgot'
                      ? 'إرسال طلب الاستعادة'
                      : 'دخول'}
            <ArrowLeft size={18} />
          </button>
        </form>
        {!setup && !invite && mode === 'login' && (
          <button
            className={a.back}
            type="button"
            onClick={() => {
              setMode('forgot')
              setError('')
              setInfo('')
            }}
          >
            نسيت كلمة المرور؟
          </button>
        )}
        {!setup && !invite && (
          <button
            className={a.back}
            type="button"
            onClick={() => {
              setMode(m => (m === 'login' ? 'register' : 'login'))
              setError('')
              setInfo('')
            }}
          >
            {mode === 'login' ? 'ما عندك حساب؟ أنشئ حسابًا الآن' : 'العودة إلى تسجيل الدخول'}
          </button>
        )}
        {inviteToken && !setup && (
          <button
            className={a.back}
            type="button"
            onClick={() => {
              sessionStorage.removeItem('souqna-invite')
              setInvite(null)
              setInviteToken('')
              setMode('login')
              setError('')
              setInfo('')
            }}
          >
            عندي حساب بالفعل
          </button>
        )}
        <div className={a.note}>
          <ShieldCheck size={18} />
          <p>
            {setup || invite
              ? 'الدخول متاح للحسابات المفعّلة والمعتمدة على المنصة.'
              : 'يمكنك إنشاء حساب جديد مباشرة أو الدخول بحسابك الحالي.'}
          </p>
        </div>
      </section>
      <p className={a.footer}>يُستخدم الاسم والبريد لإدارة حسابك وصلاحيات الدخول.</p>
    </main>
  )
}