import { useEffect, useRef, useState } from 'react'
import { submitSaleMovement } from '../services/salesService'
import { useBackHandler } from '../hooks/useHistoryNavigation'
import type { SaleItem, SaleMovementPayload, SubmitSaleResult } from '../types/sale'
import { formatCurrency } from '../utils/format'

type Submission =
  | { state: 'idle' }
  | { state: 'submitting' }
  | { state: 'success'; saleId: string; queued: boolean; draftId: string; total: number }
  | { state: 'error'; message: string }

type SaleSummaryViewProps = {
  saleDraftId: string
  items: ReadonlyArray<SaleItem>
  total: number
  itemCount: number
  buildPayload: () => SaleMovementPayload
  onBack: () => void
  onCompleted: () => void
  onNewSale: () => void
  onBackToMenu: () => void
}

export function SaleSummaryView({
  saleDraftId,
  items,
  total,
  itemCount,
  buildPayload,
  onBack,
  onCompleted,
  onNewSale,
  onBackToMenu,
}: SaleSummaryViewProps) {
  const [submission, setSubmission] = useState<Submission>({ state: 'idle' })
  const primaryRef = useRef<HTMLButtonElement>(null)

  useBackHandler(
    true,
    submission.state === 'success' ? onBackToMenu : submission.state === 'submitting' ? () => {} : onBack,
  )

  useEffect(() => {
    primaryRef.current?.focus()
  }, [submission.state])

  const handleSubmit = async () => {
    if (submission.state === 'submitting') return
    setSubmission({ state: 'submitting' })
    let result: SubmitSaleResult
    try {
      result = await submitSaleMovement(buildPayload())
    } catch {
      result = { ok: false, error: 'Ocurrió un error inesperado al guardar.' }
    }
    if (result.ok) {
      setSubmission({ state: 'success', saleId: result.saleId, queued: result.queued, draftId: saleDraftId, total })
      onCompleted()
    } else {
      setSubmission({ state: 'error', message: result.error })
    }
  }

  if (submission.state === 'success') {
    return (
      <div className="screen summary">
        <header className="header header--center">
          <span className="header__spacer" aria-hidden="true" />
          <h1 className="header__title">Movimiento registrado</h1>
          <span className="header__spacer" aria-hidden="true" />
        </header>
        <main className="summary__layout">
          <section className="card summary__done" role="status">
            <span className="summary__check" aria-hidden="true" />
            <p className="summary__eyebrow">Venta número</p>
            <p className="summary__id">{submission.queued ? submission.draftId : `#${submission.saleId}`}</p>
            <p className="summary__done-total">{formatCurrency(submission.total)}</p>
            <p className="summary__note">
              {submission.queued
                ? `Sin conexión: guardada localmente (${submission.saleId}). Se enviará a la base de datos al recuperar la señal.`
                : `Registrada en la base de datos con ID ${submission.saleId}.`}
            </p>
            <div className="summary__done-actions">
              <button type="button" className="btn btn--ghost" onClick={onBackToMenu}>
                Volver al menú
              </button>
              <button ref={primaryRef} type="button" className="btn btn--primary" onClick={onNewSale}>
                Nueva venta
              </button>
            </div>
          </section>
        </main>
      </div>
    )
  }

  const busy = submission.state === 'submitting'

  return (
    <div className="screen summary">
      <header className="header">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack} disabled={busy}>
          Volver
        </button>
        <h1 className="header__title">
          Borrador <span className="header__id">{saleDraftId}</span>
        </h1>
        <span className="header__spacer" aria-hidden="true" />
      </header>

      <main className="summary__layout">
        <section className="card summary__items" aria-label="Detalle de ítems">
          <ol className="lines">
            {items.map((item) => (
              <li key={item.productId} className="line">
                <div className="line__info">
                  <span className="line__name">{item.name}</span>
                  <span className="line__meta">
                    {item.quantity > 1
                      ? `${item.quantity} × ${formatCurrency(item.unitPrice)}`
                      : item.barcode}
                  </span>
                </div>
                <span className="line__amount">{formatCurrency(item.unitPrice * item.quantity)}</span>
              </li>
            ))}
          </ol>
        </section>

        <aside className="card summary__total-card">
          <div className="summary__row">
            <span className="summary__label">Ítems</span>
            <span className="summary__count">{itemCount}</span>
          </div>
          <div className="summary__row summary__row--total">
            <span className="summary__label">Total</span>
            <span className="summary__total">{formatCurrency(total)}</span>
          </div>

          {submission.state === 'error' && (
            <p className="summary__error" role="alert">
              {submission.message}
            </p>
          )}

          <button
            ref={primaryRef}
            type="button"
            className={`btn btn--primary summary__submit${busy ? ' btn--busy' : ''}`}
            onClick={() => void handleSubmit()}
            disabled={busy || items.length === 0}
            aria-busy={busy}
          >
            {busy ? 'Guardando' : submission.state === 'error' ? 'Reintentar' : 'Agregar movimiento'}
          </button>
        </aside>
      </main>
    </div>
  )
}
