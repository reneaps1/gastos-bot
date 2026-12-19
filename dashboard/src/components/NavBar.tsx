'use client'
import { usePathname, useRouter } from 'next/navigation'
import { Settings, LayoutDashboard, ArrowLeftRight, Target, AlertCircle, Landmark, PiggyBank, LogOut, Wallet } from 'lucide-react'
import { ThemeSelector } from './ThemeSelector'

const links = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/saldos', label: 'Saldos', icon: Wallet },
  { href: '/transacciones', label: 'Transacciones', corto: 'Movs.', icon: ArrowLeftRight },
  { href: '/presupuesto', label: 'Presupuesto', corto: 'Presup.', icon: Target },
  { href: '/ahorro', label: 'Ahorro', icon: PiggyBank },
  { href: '/deudas', label: 'Deudas', icon: AlertCircle },
  { href: '/creditos', label: 'Créditos', icon: Landmark },
]

const configLinks = [
  { href: '/configuracion/quincenas', label: 'Períodos de pago' },
  { href: '/configuracion/liquidez', label: 'Liquidez' },
  { href: '/configuracion/liquidez/reconciliar', label: 'Conciliar plan y caja', usaQuincenaActual: true },
  { href: '/configuracion/categorias', label: 'Categorías' },
  { href: '/configuracion/lineas-recurrentes', label: 'Líneas recurrentes' },
  { href: '/configuracion/usuarios', label: 'Usuarios' },
  { href: '/configuracion/audit-log', label: 'Audit Log' },
  { href: '/admin/categorias', label: 'Admin Categorías' },
  { href: '/configuracion/cuenta', label: 'Mi cuenta' },
]

export function NavBar() {
  const pathname = usePathname()
  const router = useRouter()

  if (pathname === '/login') return null

  function isActive(href: string) {
    if (href === '/') return pathname === '/'
    return pathname.startsWith(href)
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' })
    router.replace('/login')
    router.refresh()
  }

  function openConfigLink(event: React.MouseEvent<HTMLAnchorElement>, href: string, usaQuincenaActual?: boolean) {
    if (!usaQuincenaActual) return
    const quincenaId = window.localStorage.getItem('milo:selectedQuincenaId')
    if (!quincenaId) return
    event.preventDefault()
    window.location.href = `${href}?quincenaId=${quincenaId}`
  }

  const isConfigActive = pathname.startsWith('/configuracion')

  return (
    <>
      {/* ── Desktop nav ── */}
      <nav className="hidden md:flex order-last 2xl:order-none w-full 2xl:w-auto justify-between flex-wrap items-center gap-1 text-xs xl:text-sm max-xl:[&_a_svg]:hidden font-medium">
        {links.map(l => (
          <a key={l.href} href={l.href}
            className={`flex items-center gap-1.5 px-1 xl:px-2 py-1.5 rounded-lg transition-colors ${
              isActive(l.href)
                ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 font-semibold'
                : 'text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}>
            <l.icon size={15} />
            {l.label}
          </a>
        ))}

        <div className="relative group">
          <button
            className={`flex items-center gap-1.5 px-1 xl:px-2 py-1.5 rounded-lg transition-colors cursor-pointer ${
              isConfigActive
                ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 font-semibold'
                : 'text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}>
            <Settings size={14} />
            Configuración
          </button>
          <div className="absolute top-full right-0 mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg py-1 min-w-[200px] z-50 hidden group-hover:block">
            {configLinks.map(l => (
              <a key={l.href} href={l.href}
                onClick={event => openConfigLink(event, l.href, l.usaQuincenaActual)}
                className={`block px-4 py-2 text-sm transition-colors ${
                  isActive(l.href)
                    ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50 font-semibold'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}>
                {l.label}
              </a>
            ))}
          </div>
        </div>

        <ThemeSelector />
        <button onClick={handleLogout}
          className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 cursor-pointer transition-colors"
          aria-label="Cerrar sesión" title="Cerrar sesión">
          <LogOut size={16} />
        </button>
      </nav>

      {/* ── Mobile header actions ── */}
      <div className="flex items-center gap-1 md:hidden">
        <ThemeSelector />
        <button onClick={handleLogout}
          className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 cursor-pointer transition-colors"
          aria-label="Cerrar sesión" title="Cerrar sesión">
          <LogOut size={18} />
        </button>
        <a href="/configuracion"
          className={`p-2 rounded-lg transition-colors ${
            isConfigActive
              ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50'
              : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
          aria-label="Configuración">
          <Settings size={18} />
        </a>
      </div>

      {/* ── Mobile bottom tab bar ── */}
      <nav className="print:hidden fixed bottom-0 left-0 right-0 z-40 md:hidden bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 shadow-[0_-1px_12px_rgba(0,0,0,0.06)] dark:shadow-[0_-1px_12px_rgba(0,0,0,0.3)]">
        <div className="flex items-stretch justify-around"
          style={{ paddingBottom: 'env(safe-area-inset-bottom, 12px)' }}>
          {links.map(l => {
            const active = isActive(l.href)
            return (
              <a key={l.href} href={l.href}
                aria-label={l.label}
                className={`relative flex flex-col items-center justify-center gap-0.5 flex-1 min-w-0 pt-2 pb-3 min-h-[56px] transition-colors ${
                  active
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300'
                }`}>
                {active && (
                  <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-indigo-500 dark:bg-indigo-400" />
                )}
                <l.icon size={22} strokeWidth={active ? 2.2 : 1.8} />
                <span className={`text-[10px] leading-none ${active ? 'font-semibold' : 'font-medium'}`}>
                  {'corto' in l && l.corto ? l.corto : l.label}
                </span>
              </a>
            )
          })}
        </div>
      </nav>
    </>
  )
}
