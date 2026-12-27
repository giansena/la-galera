import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { lookupProductByBarcode } from '../services/salesService'
import { useBackHandler } from '../hooks/useHistoryNavigation'
import type { Product } from '../types/sale'
import { formatCurrency } from '../utils/format'
import { BarcodeScannerBox } from './BarcodeScannerBox'

type Lookup =
  | { state: 'idle' }
  | { state: 'loading'; code: string }
  | { state: 'found'; product: Product }
  | { state: 'notFound'; code: string }
  | { state: 'error'; code: string; message: string }

type SaleScannerViewProps = {
  itemCount: number
  total: number
  lastItemName: string | null
  onConfirmProduct: (product: Product) => void
  onUndo: () => void
  onClear: () => void
  onGoToSummary: () => void
  onBack: () => void
}

export function SaleScannerView({
  itemCount,
  total,
  lastItemName,
  onConfirmProduct,
  onUndo,
  onClear,
  onGoToSummary,
  onBack,
}: SaleScannerViewProps) {
  const [lookup, setLookup] = useState<Lookup>({ state: 'idle' })
  const [manualCode, setManualCode] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const okRef = useRef<HTMLButtonElement>(null)
  const requestRef = useRef(0)

  const hasItems = itemCount > 0

  useBackHandler(true, onBack)

  const resolveCode = useCallback(async (code: string) => {
    const trimmed = code.trim()
    if (!trimmed) return
    const requestId = ++requestRef.current
    setLookup({ state: 'loading', code: trimmed })
    let product: Product | null
    try {
      product = await lookupProductByBarcode(trimmed)
    } catch (err) {
      if (requestId !== requestRef.current) return
      const message = err instanceof Error && err.message ? err.message : 'No se pudo consultar el catálogo.'
      setLookup({ state: 'error', code: trimmed, message })
      return
    }
    if (requestId !== requestRef.current) return
    setLookup(product ? { state: 'found', product } : { state: 'notFound', code: trimmed })
  }, [])

  useEffect(() => {
    if (lookup.state === 'found') okRef.current?.focus()
  }, [lookup])

  useEffect(() => {
    if (!confirmClear) return
    const t = window.setTimeout(() => setConfirmClear(false), 3000)
    return () => window.clearTimeout(t)
  }, [confirmClear])

  const handleConfirm = () => {
    if (lookup.state !== 'found') return
    onConfirmProduct(lookup.product)
    setLookup({ state: 'idle' })
  }

  const handleDiscard = () => setLookup({ state: 'idle' })

  const handleManualSubmit = (event: FormEvent) => {
    event.preventDefault()
    void resolveCode(manualCode)
    setManualCode('')
  }

  const handleClear = () => {
    if (!confirmClear) {
      setConfirmClear(true)
      return
    }
    setConfirmClear(false)
    onClear()
  }

  const scannerPaused = lookup.state === 'found' || lookup.state === 'loading'

  return (
    <div className="screen sale">
      <header className="header">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          Volver
        </button>
        <h1 className="header__title">Escaneá el código de barras</h1>
        <span className="header__spacer" aria-hidden="true" />
      </header>

      <main className="sale__layout">
        <section className="sale__scanner" aria-label="Escáner">
          <BarcodeScannerBox onDetected={(code) => void resolveCode(code)} paused={scannerPaused} />
        </section>

        <section className="sale__panel" aria-label="Venta en curso">
          <div className={`reading reading--${lookup.state}`} aria-live="polite">
            {lookup.state === 'idle' && (
              <>
                <p className="reading__eyebrow">Lectura activa</p>
                <p className="reading__placeholder">
                  {lastItemName ? `Último agregado: ${lastItemName}` : 'Esperando un código'}
                </p>
              </>
            )}

            {lookup.state === 'loading' && (
              <>
                <p className="reading__eyebrow">Buscando</p>
                <p className="reading__code">{lookup.code}</p>
                <span className="module__pulse" aria-hidden="true" />
              </>
            )}

            {lookup.state === 'found' && (
              <>
                <p className="reading__eyebrow">Ítem detectado</p>
                <p className="reading__price">{formatCurrency(lookup.product.price)}</p>
                <p className="reading__meta">
                  <span className="reading__name">{lookup.product.name}</span>
                  <span className="reading__code">{lookup.product.barcode}</span>
                </p>
                <div className="reading__actions">
                  <button type="button" className="btn btn--ghost" onClick={handleDiscard}>
                    Descartar
                  </button>
                  <button ref={okRef} type="button" className="btn btn--primary reading__ok" onClick={handleConfirm}>
                    OK
                  </button>
                </div>
              </>
            )}

            {lookup.state === 'notFound' && (
              <>
                <p className="reading__eyebrow">Sin coincidencia</p>
                <p className="reading__code">{lookup.code}</p>
                <p className="reading__placeholder">El código no está en el catálogo.</p>
                <div className="reading__actions">
                  <button type="button" className="btn btn--ghost" onClick={handleDiscard}>
                    Entendido
                  </button>
                </div>
              </>
            )}

            {lookup.state === 'error' && (
              <>
                <p className="reading__eyebrow">Sin conexión</p>
                <p className="reading__code">{lookup.code}</p>
                <p className="reading__placeholder">{lookup.message}</p>
                <div className="reading__actions">
                  <button type="button" className="btn btn--ghost" onClick={handleDiscard}>
                    Cancelar
                  </button>
                  <button type="button" className="btn btn--primary reading__ok" onClick={() => void resolveCode(lookup.code)}>
                    Reintentar
                  </button>
                </div>
              </>
            )}
          </div>

          <div className="totals">
            <div className="totals__block">
              <span className="totals__label">Ítems</span>
              <span className="totals__value totals__value--count">{itemCount}</span>
            </div>
            <div className="totals__block totals__block--main">
              <span className="totals__label">Subtotal</span>
              <span className="totals__value">{formatCurrency(total)}</span>
            </div>
          </div>

          <div className="sale__controls">
            <button type="button" className="btn btn--ghost" onClick={onUndo} disabled={!hasItems}>
              Deshacer
            </button>
            <button
              type="button"
              className={`btn btn--ghost${confirmClear ? ' btn--danger' : ''}`}
              onClick={handleClear}
              disabled={!hasItems}
              aria-live="polite"
            >
              {confirmClear ? 'Confirmar limpieza' : 'Limpiar'}
            </button>
            <button
              type="button"
              className="btn btn--primary sale__total-btn"
              onClick={onGoToSummary}
              disabled={!hasItems}
            >
              Total
            </button>
          </div>
        </section>
        <form className="manual sale__manual" onSubmit={handleManualSubmit}>
          <label className="manual__label" htmlFor="manual-code">
            Código manual
          </label>
          <div className="manual__row">
            <input
              id="manual-code"
              className="manual__input"
              inputMode="numeric"
              autoComplete="off"
              placeholder="Ingresá el código"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
            />
            <button type="submit" className="btn btn--ghost btn--sm" disabled={!manualCode.trim()}>
              Buscar
            </button>
          </div>
        </form>
      </main>
    </div>
  )
}
