import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { findProductByBarcode } from '../services/stockService'
import type { StockRecord } from '../types/stock'
import { formatCurrency } from '../utils/format'
import { BarcodeScannerBox } from './BarcodeScannerBox'
import { useBackHandler } from '../hooks/useHistoryNavigation'
import { StepIndicator } from './StepIndicator'

export const STOCK_STEP_LABELS = ['Código', 'Datos', 'Confirmar'] as const

type Lookup =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'existing'; record: StockRecord }
  | { state: 'new' }
  | { state: 'error'; message: string }

type StockScanStepProps = {
  initialBarcode: string
  onNext: (barcode: string, existing: StockRecord | null) => void
  onBack: () => void
}

export function StockScanStep({ initialBarcode, onNext, onBack }: StockScanStepProps) {
  const [barcode, setBarcode] = useState(initialBarcode)
  const [lookup, setLookup] = useState<Lookup>({ state: 'idle' })
  const [manualCode, setManualCode] = useState('')
  const requestRef = useRef(0)
  const nextRef = useRef<HTMLButtonElement>(null)

  useBackHandler(true, onBack)

  const applyCode = useCallback(async (code: string) => {
    const trimmed = code.trim()
    if (!trimmed) return
    setBarcode(trimmed)
    const requestId = ++requestRef.current
    setLookup({ state: 'loading' })
    let record: StockRecord | null
    try {
      record = await findProductByBarcode(trimmed)
    } catch (err) {
      if (requestId !== requestRef.current) return
      const message = err instanceof Error && err.message ? err.message : 'No se pudo consultar el catálogo.'
      setLookup({ state: 'error', message })
      return
    }
    if (requestId !== requestRef.current) return
    setLookup(record ? { state: 'existing', record } : { state: 'new' })
  }, [])

  useEffect(() => {
    if (initialBarcode) void applyCode(initialBarcode)
  }, [initialBarcode, applyCode])

  useEffect(() => {
    if (lookup.state === 'existing' || lookup.state === 'new') nextRef.current?.focus()
  }, [lookup.state])

  const handleManualSubmit = (event: FormEvent) => {
    event.preventDefault()
    void applyCode(manualCode)
    setManualCode('')
  }

  const canContinue = barcode.length > 0 && lookup.state !== 'loading' && lookup.state !== 'error'

  const handleNext = () => {
    if (!canContinue) return
    onNext(barcode, lookup.state === 'existing' ? lookup.record : null)
  }

  return (
    <div className="screen stock">
      <header className="header">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          Volver
        </button>
        <h1 className="header__title">Agregar stock</h1>
        <span className="header__spacer" aria-hidden="true" />
      </header>

      <main className="stock__layout">
        <StepIndicator current={1} labels={STOCK_STEP_LABELS} />

        <section className="stock__scanner" aria-label="Escáner">
          <BarcodeScannerBox onDetected={(code) => void applyCode(code)} paused={lookup.state === 'loading'} />
        </section>

        <section className="stock__panel">
          <div className={`reading reading--${lookup.state === 'idle' ? 'idle' : 'found'}`} aria-live="polite">
            {barcode ? (
              <>
                <p className="reading__eyebrow">Código detectado</p>
                <p className="reading__barcode">{barcode}</p>
                {lookup.state === 'loading' && (
                  <>
                    <p className="reading__placeholder">Consultando catálogo</p>
                    <span className="module__pulse" aria-hidden="true" />
                  </>
                )}
                {lookup.state === 'existing' && (
                  <div className="reading__existing">
                    <span className="reading__tag">Producto existente</span>
                    <p className="reading__meta">
                      <span className="reading__name">{lookup.record.name}</span>
                      <span className="reading__code">{formatCurrency(lookup.record.price)}</span>
                      {lookup.record.quantity > 0 && (
                        <span className="reading__code">{lookup.record.quantity} en stock</span>
                      )}
                    </p>
                  </div>
                )}
                {lookup.state === 'new' && (
                  <div className="reading__existing">
                    <span className="reading__tag reading__tag--new">Producto nuevo</span>
                    <p className="reading__placeholder">Vas a cargar nombre, precio y cantidad.</p>
                  </div>
                )}
                {lookup.state === 'error' && (
                  <div className="reading__existing">
                    <span className="reading__tag">Sin conexión</span>
                    <p className="reading__placeholder">{lookup.message}</p>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => void applyCode(barcode)}>
                      Reintentar
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <p className="reading__eyebrow">Código de barras</p>
                <p className="reading__placeholder">Apuntá la cámara al código o ingresalo manualmente.</p>
              </>
            )}
          </div>

          <form className="manual" onSubmit={handleManualSubmit}>
            <label className="manual__label" htmlFor="stock-manual-code">
              Código manual
            </label>
            <div className="manual__row">
              <input
                id="stock-manual-code"
                className="manual__input"
                inputMode="numeric"
                autoComplete="off"
                placeholder="Ingresá el código"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
              />
              <button type="submit" className="btn btn--ghost btn--sm" disabled={!manualCode.trim()}>
                Usar
              </button>
            </div>
          </form>
        </section>

        <footer className="stock__footer">
          <button
            ref={nextRef}
            type="button"
            className="btn btn--primary stock__next"
            onClick={handleNext}
            disabled={!canContinue}
          >
            Siguiente
          </button>
        </footer>
      </main>
    </div>
  )
}
