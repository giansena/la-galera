import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  computeSalesKpis,
  filterSalesMovements,
  KPI_WINDOWS,
  listSalesMovements,
  paginateSales,
  SALES_PAGE_SIZE,
} from '../services/salesService'
import type { SaleMovement, SalesKpiValue } from '../types/sale'
import { formatCurrency, formatDateTime } from '../utils/format'
import { SaleDetailModal } from './SaleDetailModal'

type LoadState = { state: 'loading' } | { state: 'ready'; sales: SaleMovement[] } | { state: 'error'; message: string }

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
  const [query, setQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(SALES_PAGE_SIZE)
  const [selected, setSelected] = useState<SaleMovement | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const lastFocusedRef = useRef<HTMLElement | null>(null)

  const refresh = useCallback(async () => {
    try {
      const sales = await listSalesMovements()
      setLoad({ state: 'ready', sales })
    } catch {
      setLoad({ state: 'error', message: 'No se pudieron cargar las ventas.' })
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const sales = load.state === 'ready' ? load.sales : []
  const trimmedQuery = query.trim()

  const kpis = useMemo(() => computeSalesKpis(sales), [sales])
  const filtered = useMemo(() => filterSalesMovements(sales, trimmedQuery), [sales, trimmedQuery])
  const { visible, hasMore } = paginateSales(filtered, visibleCount)

  useEffect(() => {
    setVisibleCount(SALES_PAGE_SIZE)
  }, [trimmedQuery])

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

          {load.state === 'ready' && sales.length === 0 && (
            <div className="inventory__state">
              <p className="inventory__state-title">Todavía no hay ventas registradas</p>
              <p>Las ventas confirmadas desde el módulo Venta aparecerán acá.</p>
            </div>
          )}

          {load.state === 'ready' && sales.length > 0 && filtered.length === 0 && (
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
                Mostrando <span className="num">{visible.length}</span> de <span className="num">{filtered.length}</span>
                {trimmedQuery ? ' coincidencias' : filtered.length === 1 ? ' venta' : ' ventas'}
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
                    className="btn btn--ghost"
                    onClick={() => setVisibleCount((n) => n + SALES_PAGE_SIZE)}
                  >
                    Cargar más
                    <span className="movements__more-hint">
                      {Math.min(SALES_PAGE_SIZE, filtered.length - visible.length)} de {filtered.length - visible.length} restantes
                    </span>
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </main>

      <SaleDetailModal sale={selected} onClose={closeSale} />
    </div>
  )
}
