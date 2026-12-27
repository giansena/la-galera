import { useEffect, useRef, useState } from 'react'
import { saveStockEntry } from '../services/stockService'
import type { SaveStockResult, StockDraft, StockEntryPayload, StockRecord } from '../types/stock'
import { formatCurrency } from '../utils/format'
import { StepIndicator } from './StepIndicator'
import { STOCK_STEP_LABELS } from './StockScanStep'
import { useBackHandler } from '../hooks/useHistoryNavigation'

type Submission =
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'success'; record: StockRecord; queued: boolean; added: number }
  | { state: 'error'; message: string }

type StockSummaryStepProps = {
  draft: StockDraft & { price: number; quantity: number }
  onBack: () => void
  onAddAnother: () => void
  onBackToStockMenu: () => void
}

export function StockSummaryStep({ draft, onBack, onAddAnother, onBackToStockMenu }: StockSummaryStepProps) {
  const [submission, setSubmission] = useState<Submission>({ state: 'idle' })
  const primaryRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    primaryRef.current?.focus()
  }, [submission.state])

  const existing = draft.existing
  const priceChanged = existing != null && existing.price !== draft.price
  const nameChanged = existing != null && existing.name !== draft.name

  const buildPayload = (): StockEntryPayload => ({
    barcode: draft.barcode,
    name: draft.name,
    price: draft.price,
    quantity: draft.quantity,
    previous: existing ? { productId: existing.productId, price: existing.price, quantity: existing.quantity } : null,
    currency: 'ARS',
    createdAt: new Date().toISOString(),
    source: 'pwa',
  })

  useBackHandler(
    true,
    submission.state === 'success' ? onBackToStockMenu : submission.state === 'saving' ? () => {} : onBack,
  )

  const handleSave = async () => {
    if (submission.state === 'saving') return
    setSubmission({ state: 'saving' })
    let result: SaveStockResult
    try {
      result = await saveStockEntry(buildPayload())
    } catch {
      result = { ok: false, error: 'Ocurrió un error inesperado al guardar.' }
    }
    if (result.ok) {
      setSubmission({ state: 'success', record: result.record, queued: result.queued, added: draft.quantity })
    } else {
      setSubmission({ state: 'error', message: result.error })
    }
  }

  if (submission.state === 'success') {
    const { record, added, queued } = submission
    return (
      <div className="screen stock">
        <header className="header header--center">
          <span className="header__spacer" aria-hidden="true" />
          <h1 className="header__title">Stock actualizado</h1>
          <span className="header__spacer" aria-hidden="true" />
        </header>
        <main className="stock__layout stock__layout--single">
          <section className="card summary__done" role="status">
            <span className="summary__check" aria-hidden="true" />
            <p className="summary__eyebrow">{record.name}</p>
            <p className="summary__done-total">
              +{added} <span className="summary__unit">{added === 1 ? 'unidad' : 'unidades'}</span>
            </p>
            <p className="summary__id">{record.quantity} en stock</p>
            <p className="summary__note">
              {queued
                ? 'Guardado localmente. Se sincronizará con la base de datos.'
                : 'Registrado en la base de datos.'}
            </p>
            <div className="summary__done-actions">
              <button type="button" className="btn btn--ghost" onClick={onBackToStockMenu}>
                Menú de Stock
              </button>
              <button ref={primaryRef} type="button" className="btn btn--primary" onClick={onAddAnother}>
                Cargar otro
              </button>
            </div>
          </section>
        </main>
      </div>
    )
  }

  const busy = submission.state === 'saving'

  return (
    <div className="screen stock">
      <header className="header">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack} disabled={busy}>
          Volver
        </button>
        <h1 className="header__title">Agregar stock</h1>
        <span className="header__spacer" aria-hidden="true" />
      </header>

      <main className="stock__layout stock__layout--single">
        <StepIndicator current={3} labels={STOCK_STEP_LABELS} />

        <section className="card review" aria-label="Resumen de la carga">
          <dl className="review__list">
            <div className="review__row">
              <dt className="review__label">Código de barras</dt>
              <dd className="review__value review__value--mono">{draft.barcode}</dd>
            </div>
            <div className="review__row">
              <dt className="review__label">Nombre</dt>
              <dd className="review__value">
                {draft.name}
                {nameChanged && <span className="review__hint">antes: {existing.name}</span>}
              </dd>
            </div>
            <div className="review__row">
              <dt className="review__label">Precio</dt>
              <dd className="review__value review__value--num">
                {formatCurrency(draft.price)}
                {priceChanged && <span className="review__hint">antes: {formatCurrency(existing.price)}</span>}
              </dd>
            </div>
            <div className="review__row review__row--highlight">
              <dt className="review__label">Cantidad</dt>
              <dd className="review__value review__value--num review__value--big">
                +{draft.quantity}
                {existing && existing.quantity > 0 && (
                  <span className="review__hint">
                    {existing.quantity} → {existing.quantity + draft.quantity} en stock
                  </span>
                )}
              </dd>
            </div>
          </dl>

          <p className="review__status">
            {existing
              ? priceChanged
                ? 'Producto existente: se suma stock y se actualiza el precio.'
                : 'Producto existente: se suma stock.'
              : 'Producto nuevo: se crea en el catálogo con este stock inicial.'}
          </p>

          {submission.state === 'error' && (
            <p className="summary__error" role="alert">
              {submission.message}
            </p>
          )}

          <footer className="stock__footer stock__footer--inline">
            <button
              ref={primaryRef}
              type="button"
              className={`btn btn--primary stock__next${busy ? ' btn--busy' : ''}`}
              onClick={() => void handleSave()}
              disabled={busy}
              aria-busy={busy}
            >
              {busy ? 'Guardando' : submission.state === 'error' ? 'Reintentar' : 'Guardar'}
            </button>
          </footer>
        </section>
      </main>
    </div>
  )
}
