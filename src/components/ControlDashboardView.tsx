import { useCallback, useEffect, useRef, useState } from 'react'
import { useBackHandler } from '../hooks/useHistoryNavigation'
import { fetchSalesKpis, fetchSalesPage, KPI_WINDOWS, SALES_PAGE_SIZE } from '../services/salesService'
import type { SaleMovement, SalesKpis, SalesKpiValue } from '../types/sale'
import { formatCurrency, formatDateTime } from '../utils/format'
import { SaleDetailModal } from './SaleDetailModal'

type LoadState =
  | { state: 'loading' }
  | { state: 'ready'; sales: SaleMovement[]; total: number; hasMore: boolean; page: number }
  | { state: 'error'; message: string }

const EMPTY_KPIS: SalesKpis = { today: { total: 0, count: 0 }, last7Days: { total: 0, count: 0 }, last30Days: { total: 0, count: 0 } }
const SEARCH_DEBOUNCE_MS = 300

type ControlDashboardViewProps = {
  onBack: () => void
}

function salesLabel(count: number): string {
  return count === 1 ? '1 venta' : `${count} ventas`
}

function summarizeLines(sale: SaleMovement): string {
  const names = sale.lines.map((l) => (l.quantity > 1 ? `${l.quantity}× ${l.name}` : l.name))
  if (names.length <= 2) return names.join(', ')
  return `${names.slice(0, 2).join(', ')} y ${names.length - 2} más`
}

function KpiCard({ label, hint, value }: { label: string; hint: string; value: SalesKpiValue }) {
  return (
    <article className="kpi">
      <p className="kpi__label">{label}</p>
      <p className="kpi__value">{formatCurrency(value.total)}</p>
      <p className="kpi__meta">
        <span className="kpi__count">{salesLabel(value.count)}</span>
        <span className="kpi__hint">{hint}</span>
      </p>
    </article>
  )
}

export function ControlDashboardView({ onBack }: ControlDashboardViewProps) {
  const [load, setLoad] = useState<LoadState>({ state: 'loading' })
  const [kpis, setKpis] = useState<SalesKpis>(EMPTY_KPIS)
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)
  const [selected, setSelected] = useState<SaleMovement | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const lastFocusedRef = useRef<HTMLElement | null>(null)
  const requestSeq = useRef(0)

  useBackHandler(true, onBack)

  const trimmedQuery = query.trim()

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(trimmedQuery), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [trimmedQuery])

  const refresh = useCallback(async () => {
    const seq = ++requestSeq.current
    setLoad({ state: 'loading' })
    try {
      const [page, kpiData] = await Promise.all([fetchSalesPage(1, debouncedQuery), fetchSalesKpis().catch(() => null)])
      if (seq !== requestSeq.current) return
      if (kpiData) setKpis(kpiData)
      setLoad({ state: 'ready', sales: page.items, total: page.total, hasMore: page.hasMore, page: page.page })
    } catch {
      if (seq !== requestSeq.current) return
      setLoad({ state: 'error', message: 'No se pudieron cargar las ventas. Verificá la conexión con el servidor.' })
    }
  }, [debouncedQuery])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const loadMore = async () => {
    if (load.state !== 'ready' || loadingMore) return
    setLoadingMore(true)
    const seq = requestSeq.current
    try {
      const next = await fetchSalesPage(load.page + 1, debouncedQuery)
      if (seq !== requestSeq.current) return
      setLoad((prev) =>
        prev.state === 'ready'
          ? { state: 'ready', sales: [...prev.sales, ...next.items], total: next.total, hasMore: next.hasMore, page: next.page }
          : prev,
      )
    } catch {
      // Se mantiene lo ya cargado; el botón permite reintentar.
    } finally {
      setLoadingMore(false)
    }
  }

  const sales = load.state === 'ready' ? load.sales : []
  const total = load.state === 'ready' ? load.total : 0
  const hasMore = load.state === 'ready' && load.hasMore
  const visible = sales
  const filtered = sales

  const clearSearch = () => {
    setQuery('')
    searchRef.current?.focus()
  }

  const openSale = (sale: SaleMovement, trigger: HTMLElement) => {
    lastFocusedRef.current = trigger
    setSelected(sale)
  }

  const closeSale = () => {
    setSelected(null)
    lastFocusedRef.current?.focus()
  }

  const refreshKpis = useCallback(async () => {
    try {
      setKpis(await fetchSalesKpis())
    } catch {
      // Los KPIs se vuelven a pedir en el próximo refresh completo.
    }
  }, [])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 5000)
    return () => window.clearTimeout(t)
  }, [notice])

  // Tras editar: la fila se actualiza en sitio (sin perder páginas cargadas) y se recalculan los KPIs.
  const handleSaleUpdated = (sale: SaleMovement) => {
    setSelected(sale)
    setLoad((prev) =>
      prev.state === 'ready' ? { ...prev, sales: prev.sales.map((s) => (s.saleId === sale.saleId ? sale : s)) } : prev,
    )
    void refreshKpis()
  }

  // Tras borrar: la venta sale del listado y del conteo; el stock ya fue repuesto en SQL.
  const handleSaleDeleted = (saleId: string, restoredQty: number) => {
    const number = selected?.saleNumber
    setSelected(null)
    lastFocusedRef.current = null
    setLoad((prev) =>
      prev.state === 'ready'
        ? { ...prev, sales: prev.sales.filter((s) => s.saleId !== saleId), total: Math.max(0, prev.total - 1) }
        : prev,
    )
    setNotice(
      `Venta${number != null ? ` #${number}` : ''} borrada. Se repusieron ${restoredQty === 1 ? '1 unidad' : `${restoredQty} unidades`} al stock.`,
    )
    void refreshKpis()
  }

  return (
    <div className="screen control">
      <header className="header">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          Volver
        </button>
        <h1 className="header__title">Control</h1>
        <span className="header__spacer" aria-hidden="true" />
      </header>

      <main className="control__layout">
        <section className="kpis" aria-label="Indicadores">
          <KpiCard label="Hoy" hint="desde las 00:00" value={kpis.today} />
          <KpiCard label="Últimos 7 días" hint={`ventana móvil de ${KPI_WINDOWS.last7Days} días`} value={kpis.last7Days} />
          <KpiCard label="Último mes" hint={`ventana móvil de ${KPI_WINDOWS.last30Days} días`} value={kpis.last30Days} />
        </section>

        <section className="movements" aria-label="Movimientos">
          {notice && (
            <p className="review__saved movements__notice" role="status">
              {notice}
            </p>
          )}
          <div className="movements__toolbar">
            <h2 className="movements__title">Movimientos</h2>
            <div className="search" role="search">
              <span className="search__icon" aria-hidden="true" />
              <input
                ref={searchRef}
                className="search__input"
                type="search"
                inputMode="search"
                autoComplete="off"
                placeholder="Buscar por número, producto, código, monto o fecha"
                aria-label="Buscar movimientos"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button type="button" className="search__clear" onClick={clearSearch} aria-label="Limpiar búsqueda">
                  <span aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {load.state === 'loading' && (
            <div className="inventory__state" role="status">
              <span className="module__pulse" aria-hidden="true" />
              <p>Cargando ventas</p>
            </div>
          )}

          {load.state === 'error' && (
            <div className="inventory__state" role="alert">
              <p>{load.message}</p>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => void refresh()}>
                Reintentar
              </button>
            </div>
          )}

          {load.state === 'ready' && sales.length === 0 && !debouncedQuery && (
            <div className="inventory__state">
              <p className="inventory__state-title">Todavía no hay ventas registradas</p>
              <p>Las ventas confirmadas desde el módulo Venta aparecerán acá.</p>
            </div>
          )}

          {load.state === 'ready' && filtered.length === 0 && debouncedQuery && (
            <div className="inventory__state">
              <p className="inventory__state-title">Sin resultados para “{trimmedQuery}”</p>
              <p>Probá con el número de venta, un producto, un código de barras o un monto.</p>
              <button type="button" className="btn btn--ghost btn--sm" onClick={clearSearch}>
                Limpiar búsqueda
              </button>
            </div>
          )}

          {filtered.length > 0 && (
            <>
              <p className="movements__count" aria-live="polite">
                Mostrando <span className="num">{visible.length}</span> de <span className="num">{total}</span>
                {debouncedQuery ? ' coincidencias' : total === 1 ? ' venta' : ' ventas'}
              </p>

              <ol className="sales">
                {visible.map((sale) => (
                  <li key={sale.saleId}>
                    <button
                      type="button"
                      className="sale-row"
                      onClick={(e) => openSale(sale, e.currentTarget)}
                      aria-haspopup="dialog"
                    >
                      <span className="sale-row__num">#{sale.saleNumber}</span>
                      <span className="sale-row__body">
                        <span className="sale-row__date">{formatDateTime(sale.createdAt)}</span>
                        <span className="sale-row__items">{summarizeLines(sale)}</span>
                      </span>
                      <span className="sale-row__total">
                        <span className="sale-row__amount">{formatCurrency(sale.total)}</span>
                        <span className="sale-row__count">{sale.itemCount === 1 ? '1 ítem' : `${sale.itemCount} ítems`}</span>
                      </span>
                      <span className="sale-row__chevron" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ol>

              {hasMore && (
                <div className="movements__more">
                  <button
                    type="button"
                    className={`btn btn--ghost${loadingMore ? ' btn--busy' : ''}`}
                    onClick={() => void loadMore()}
                    disabled={loadingMore}
                    aria-busy={loadingMore}
                  >
                    {loadingMore ? 'Cargando' : 'Cargar más'}
                    <span className="movements__more-hint">
                      {Math.min(SALES_PAGE_SIZE, total - visible.length)} de {total - visible.length} restantes
                    </span>
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </main>

      <SaleDetailModal sale={selected} onClose={closeSale} onUpdated={handleSaleUpdated} onDeleted={handleSaleDeleted} />
    </div>
  )
}
