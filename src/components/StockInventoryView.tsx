import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useBackHandler } from '../hooks/useHistoryNavigation'
import { listStockItems } from '../services/stockService'
import type { StockRecord } from '../types/stock'
import { formatCurrency } from '../utils/format'
import {
  getStockPriority,
  STOCK_PRIORITY_META,
  STOCK_PRIORITY_ORDER,
  type StockPriority,
} from '../utils/stockPriority'
import { StockItemDetailView } from './StockItemDetailView'

type LoadState = { state: 'loading' } | { state: 'ready'; items: StockRecord[] } | { state: 'error'; message: string }

type StockInventoryViewProps = {
  onBack: () => void
  onAddStock: () => void
}

const DEFAULT_EXPANDED: Record<StockPriority, boolean> = { critical: true, moderate: false, minor: false }

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

function highlight(text: string, query: string): ReactNode {
  if (!query) return text
  const index = normalize(text).indexOf(normalize(query))
  if (index < 0) return text
  const end = index + query.length
  return (
    <>
      {text.slice(0, index)}
      <mark className="hl">{text.slice(index, end)}</mark>
      {text.slice(end)}
    </>
  )
}

export function StockInventoryView({ onBack, onAddStock }: StockInventoryViewProps) {
  const [load, setLoad] = useState<LoadState>({ state: 'loading' })
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Record<StockPriority, boolean>>(DEFAULT_EXPANDED)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  // Queda registrado debajo del handler del detalle: Atrás desde el detalle vuelve al listado,
  // y desde el listado vuelve al menú de Stock.
  useBackHandler(true, onBack)

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 5000)
    return () => window.clearTimeout(t)
  }, [notice])

  const refresh = useCallback(async () => {
    try {
      const items = await listStockItems()
      setLoad({ state: 'ready', items })
    } catch {
      setLoad({ state: 'error', message: 'No se pudo cargar el stock.' })
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const items = load.state === 'ready' ? load.items : []
  const trimmedQuery = query.trim()

  const filtered = useMemo(() => {
    if (!trimmedQuery) return items
    const q = normalize(trimmedQuery)
    return items.filter((item) => normalize(item.name).includes(q) || item.barcode.includes(q))
  }, [items, trimmedQuery])

  const groups = useMemo(() => {
    const byPriority: Record<StockPriority, StockRecord[]> = { critical: [], moderate: [], minor: [] }
    for (const item of filtered) byPriority[getStockPriority(item.quantity)].push(item)
    for (const list of Object.values(byPriority)) list.sort((a, b) => a.quantity - b.quantity || a.name.localeCompare(b.name, 'es'))
    return byPriority
  }, [filtered])

  // Con búsqueda activa, los grupos con coincidencias se expanden solos.
  useEffect(() => {
    if (!trimmedQuery) return
    setExpanded((prev) => {
      const next = { ...prev }
      for (const p of STOCK_PRIORITY_ORDER) if (groups[p].length > 0) next[p] = true
      return next
    })
  }, [trimmedQuery, groups])

  const toggle = (p: StockPriority) => setExpanded((prev) => ({ ...prev, [p]: !prev[p] }))

  const clearSearch = () => {
    setQuery('')
    searchRef.current?.focus()
  }

  const handleSaved = (record: StockRecord) => {
    setLoad((prev) =>
      prev.state === 'ready'
        ? { state: 'ready', items: prev.items.map((it) => (it.productId === record.productId ? record : it)) }
        : prev,
    )
  }

  const handleDeleted = (productId: string, mode: 'deleted' | 'deactivated') => {
    const removed = items.find((it) => it.productId === productId)
    setSelectedId(null)
    setLoad((prev) => (prev.state === 'ready' ? { state: 'ready', items: prev.items.filter((it) => it.productId !== productId) } : prev))
    setNotice(
      removed
        ? mode === 'deleted'
          ? `${removed.name} se eliminó del stock.`
          : `${removed.name} se dio de baja; sus ventas anteriores se conservan.`
        : 'Producto eliminado.',
    )
  }

  const selected = selectedId ? items.find((it) => it.productId === selectedId) ?? null : null

  if (selected) {
    return (
      <StockItemDetailView
        key={selected.productId}
        record={selected}
        onBack={() => setSelectedId(null)}
        onSaved={handleSaved}
        onDeleted={handleDeleted}
      />
    )
  }

  const criticalCount = items.filter((it) => getStockPriority(it.quantity) === 'critical').length

  return (
    <div className="screen stock">
      <header className="header header--stack">
        <div className="header__row">
          <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
            Volver
          </button>
          <h1 className="header__title">Ver stock</h1>
          <span className="header__spacer" aria-hidden="true" />
        </div>
        <div className="search" role="search">
          <span className="search__icon" aria-hidden="true" />
          <input
            ref={searchRef}
            className="search__input"
            type="search"
            inputMode="search"
            autoComplete="off"
            placeholder="Buscar por nombre o código"
            aria-label="Buscar por nombre o código de barras"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="search__clear" onClick={clearSearch} aria-label="Limpiar búsqueda">
              <span aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      <main className="inventory" aria-label="Inventario">
        {notice && (
          <p className="review__saved inventory__notice" role="status">
            {notice}
          </p>
        )}

        {load.state === 'loading' && (
          <div className="inventory__state" role="status">
            <span className="module__pulse" aria-hidden="true" />
            <p>Cargando stock</p>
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

        {load.state === 'ready' && items.length === 0 && (
          <div className="inventory__state">
            <p className="inventory__state-title">Todavía no hay productos en stock</p>
            <p>Cargá el primer ingreso desde Agregar stock.</p>
            <button type="button" className="btn btn--primary" onClick={onAddStock}>
              Agregar stock
            </button>
          </div>
        )}

        {load.state === 'ready' && items.length > 0 && (
          <>
            <p className="inventory__summary" aria-live="polite">
              <span className="inventory__summary-num">{filtered.length}</span>
              {trimmedQuery ? ` de ${items.length} productos` : items.length === 1 ? ' producto' : ' productos'}
              {!trimmedQuery && criticalCount > 0 && (
                <>
                  {' · '}
                  <span className="inventory__summary-critical">
                    <span className="inventory__summary-num">{criticalCount}</span>
                    {criticalCount === 1 ? ' crítico' : ' críticos'}
                  </span>
                </>
              )}
            </p>

            {filtered.length === 0 && (
              <div className="inventory__state">
                <p className="inventory__state-title">Sin resultados para “{trimmedQuery}”</p>
                <button type="button" className="btn btn--ghost btn--sm" onClick={clearSearch}>
                  Limpiar búsqueda
                </button>
              </div>
            )}

            {STOCK_PRIORITY_ORDER.map((priority) => {
              const list = groups[priority]
              const isOpen = expanded[priority]
              const meta = STOCK_PRIORITY_META[priority]
              const panelId = `group-${priority}`
              return (
                <section key={priority} className={`group group--${priority}${isOpen ? ' group--open' : ''}`}>
                  <h2 className="group__heading">
                    <button
                      type="button"
                      className="group__toggle"
                      onClick={() => toggle(priority)}
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                    >
                      <span className="group__dot" aria-hidden="true" />
                      <span className="group__text">
                        <span className="group__label">{meta.label}</span>
                        <span className="group__range">{meta.range}</span>
                      </span>
                      <span className="group__count">{list.length}</span>
                      <span className="group__chevron" aria-hidden="true" />
                    </button>
                  </h2>

                  <div id={panelId} className="group__body" aria-hidden={!isOpen}>
                    <div className="group__inner">
                      {list.length === 0 ? (
                        <p className="group__empty">
                          {trimmedQuery ? 'Sin coincidencias en este grupo.' : 'No hay productos en este rango.'}
                        </p>
                      ) : (
                        <ul className="items">
                          {list.map((item) => (
                            <li key={item.productId}>
                              <button
                                type="button"
                                className="item"
                                onClick={() => setSelectedId(item.productId)}
                                tabIndex={isOpen ? 0 : -1}
                              >
                                <span className="item__info">
                                  <span className="item__name">{highlight(item.name, trimmedQuery)}</span>
                                  <span className="item__meta">
                                    <span className="item__barcode">{highlight(item.barcode, trimmedQuery)}</span>
                                    <span className="item__price">{formatCurrency(item.price)}</span>
                                  </span>
                                </span>
                                <span className="item__qty">
                                  <span className="item__qty-num">{item.quantity}</span>
                                  <span className="item__qty-label">{item.quantity === 1 ? 'unidad' : 'unidades'}</span>
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </section>
              )
            })}
          </>
        )}
      </main>
    </div>
  )
}
