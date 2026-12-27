import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useBackHandler } from '../hooks/useHistoryNavigation'
import { deleteSale, updateSale } from '../services/salesService'
import type { SaleMovement } from '../types/sale'
import { formatCurrency, formatDateTime } from '../utils/format'

type SaleDetailModalProps = {
  sale: SaleMovement | null
  onClose: () => void
  /** La venta fue editada en el servidor: trae la versión recalculada. */
  onUpdated: (sale: SaleMovement) => void
  /** La venta fue anulada: `restoredQty` unidades volvieron al stock. */
  onDeleted: (saleId: string, restoredQty: number) => void
}

type Mode = 'view' | 'edit' | 'confirmDelete'

type Submission =
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'deleting' }
  | { state: 'saved' }
  | { state: 'error'; message: string }

const STATUS_LABEL: Record<SaleMovement['status'], string> = {
  queued: 'Pendiente de sincronizar',
  synced: 'Sincronizada',
}

function unitsLabel(n: number): string {
  return n === 1 ? '1 unidad' : `${n} unidades`
}

export function SaleDetailModal({ sale, onClose, onUpdated, onDeleted }: SaleDetailModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (sale && !dialog.open) dialog.showModal()
    if (!sale && dialog.open) dialog.close()
  }, [sale])

  const handleBackdropClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) onClose()
  }

  return (
    <dialog
      ref={dialogRef}
      className="modal"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={handleBackdropClick}
      aria-labelledby="sale-detail-title"
    >
      {sale && <SaleDetailPanel key={sale.saleId} sale={sale} onClose={onClose} onUpdated={onUpdated} onDeleted={onDeleted} />}
    </dialog>
  )
}

type SaleDetailPanelProps = Omit<SaleDetailModalProps, 'sale'> & { sale: SaleMovement }

/** Contenido del modal; se remonta por `saleId` para que cada venta arranque en modo lectura. */
function SaleDetailPanel({ sale, onClose, onUpdated, onDeleted }: SaleDetailPanelProps) {
  const [mode, setMode] = useState<Mode>('view')
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [submission, setSubmission] = useState<Submission>({ state: 'idle' })

  const busy = submission.state === 'saving' || submission.state === 'deleting'
  const editable = sale.status === 'synced'

  useBackHandler(true, busy ? () => {} : mode === 'view' ? onClose : () => setMode('view'))

  const draftLines = useMemo(
    () =>
      sale.lines.map((line) => {
        const quantity = quantities[line.productId] ?? line.quantity
        return { ...line, draftQuantity: quantity, draftTotal: quantity * line.unitPrice }
      }),
    [sale.lines, quantities],
  )

  const draftTotal = draftLines.reduce((acc, l) => acc + l.draftTotal, 0)
  const draftCount = draftLines.reduce((acc, l) => acc + l.draftQuantity, 0)
  const dirty = draftLines.some((l) => l.draftQuantity !== l.quantity)
  const allRemoved = draftCount === 0

  const startEdit = () => {
    setQuantities({})
    setSubmission({ state: 'idle' })
    setMode('edit')
  }

  const cancelEdit = () => {
    setQuantities({})
    setSubmission((s) => (s.state === 'error' ? { state: 'idle' } : s))
    setMode('view')
  }

  const setQuantity = (productId: string, next: number) => {
    setQuantities((q) => ({ ...q, [productId]: Math.max(0, next) }))
    setSubmission((s) => (s.state === 'error' ? { state: 'idle' } : s))
  }

  const handleSave = async () => {
    if (busy || !dirty || allRemoved) return
    setSubmission({ state: 'saving' })
    const result = await updateSale(
      sale.saleId,
      draftLines.filter((l) => l.draftQuantity > 0).map((l) => ({ productId: l.productId, quantity: l.draftQuantity })),
    )
    if (result.ok) {
      setQuantities({})
      setSubmission({ state: 'saved' })
      setMode('view')
      onUpdated(result.sale)
    } else {
      setSubmission({ state: 'error', message: result.error })
    }
  }

  const handleDelete = async () => {
    if (busy) return
    setSubmission({ state: 'deleting' })
    const result = await deleteSale(sale.saleId)
    if (result.ok) {
      onDeleted(result.saleId, result.restoredQty)
    } else {
      setSubmission({ state: 'error', message: result.error })
    }
  }

  return (
    <div className="modal__panel">
      <header className="modal__header">
        <div>
          <p className="modal__eyebrow">{mode === 'edit' ? 'Editando venta' : mode === 'confirmDelete' ? 'Borrar venta' : 'Venta número'}</p>
          <h2 id="sale-detail-title" className="modal__title">
            #{sale.saleNumber}
          </h2>
        </div>
        <button type="button" className="modal__close" onClick={onClose} aria-label="Cerrar detalle" disabled={busy} autoFocus>
          <span aria-hidden="true" />
        </button>
      </header>

      <p className="modal__meta">
        <span>{formatDateTime(sale.createdAt)}</span>
        <span className={`sale-status sale-status--${sale.status}`}>{STATUS_LABEL[sale.status]}</span>
      </p>

      {mode === 'confirmDelete' ? (
        <div className="modal__confirm" role="alertdialog" aria-labelledby="sale-delete-title" aria-describedby="sale-delete-text">
          <p id="sale-delete-title" className="modal__confirm-title">
            ¿Borrar la venta #{sale.saleNumber}?
          </p>
          <p id="sale-delete-text" className="modal__confirm-text">
            Se repondrán {unitsLabel(sale.itemCount)} al stock y {formatCurrency(sale.total)} dejarán de contar en los
            indicadores. La venta queda anulada y esta acción no se puede deshacer.
          </p>
          <ul className="modal__confirm-lines">
            {sale.lines.map((line) => (
              <li key={line.productId}>
                <span className="num">+{line.quantity}</span> {line.name}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <ol className={`lines modal__lines${mode === 'edit' ? ' modal__lines--edit' : ''}`}>
          {draftLines.map((line) => {
            const removed = mode === 'edit' && line.draftQuantity === 0
            return (
              <li key={line.productId} className={`line${removed ? ' line--removed' : ''}`}>
                <div className="line__info">
                  <span className="line__name">{line.name}</span>
                  <span className="line__meta">
                    {mode === 'edit'
                      ? `${formatCurrency(line.unitPrice)} c/u · antes ${line.quantity}`
                      : line.quantity > 1
                        ? `${line.quantity} × ${formatCurrency(line.unitPrice)}`
                        : line.barcode}
                  </span>
                </div>

                {mode === 'edit' ? (
                  <div className="line__edit">
                    {removed ? (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => setQuantity(line.productId, line.quantity)}
                        disabled={busy}
                      >
                        Restaurar
                      </button>
                    ) : (
                      <>
                        <div className="stepper stepper--compact">
                          <button
                            type="button"
                            className="stepper__btn"
                            onClick={() => setQuantity(line.productId, line.draftQuantity - 1)}
                            disabled={busy}
                            aria-label={`Restar una unidad de ${line.name}`}
                          >
                            −
                          </button>
                          <span className="stepper__input stepper__value" aria-live="polite">
                            {line.draftQuantity}
                          </span>
                          <button
                            type="button"
                            className="stepper__btn"
                            onClick={() => setQuantity(line.productId, line.draftQuantity + 1)}
                            disabled={busy}
                            aria-label={`Sumar una unidad de ${line.name}`}
                          >
                            +
                          </button>
                        </div>
                        <button
                          type="button"
                          className="line__remove"
                          onClick={() => setQuantity(line.productId, 0)}
                          disabled={busy}
                        >
                          Quitar
                        </button>
                      </>
                    )}
                    <span className="line__amount">{removed ? '—' : formatCurrency(line.draftTotal)}</span>
                  </div>
                ) : (
                  <span className="line__amount">{formatCurrency(line.lineTotal)}</span>
                )}
              </li>
            )
          })}
        </ol>
      )}

      {submission.state === 'error' && (
        <p className="summary__error" role="alert">
          {submission.message}
        </p>
      )}

      {submission.state === 'saved' && mode === 'view' && (
        <p className="review__saved" role="status">
          Venta actualizada. El stock y los indicadores ya reflejan el cambio.
        </p>
      )}

      {mode === 'edit' && allRemoved && (
        <p className="modal__hint" role="status">
          Para quitar todos los productos, borrá la venta completa.
        </p>
      )}

      <footer className="modal__footer">
        {mode !== 'confirmDelete' && (
          <>
            <div className="summary__row">
              <span className="summary__label">Ítems</span>
              <span className="summary__count">
                {mode === 'edit' && dirty ? (
                  <>
                    <s className="modal__before">{sale.itemCount}</s> {draftCount}
                  </>
                ) : (
                  sale.itemCount
                )}
              </span>
            </div>
            <div className="summary__row summary__row--total">
              <span className="summary__label">Total</span>
              <span className="summary__total modal__total">
                {formatCurrency(mode === 'edit' ? draftTotal : sale.total)}
              </span>
            </div>
            {mode === 'edit' && dirty && <p className="modal__before-hint">antes: {formatCurrency(sale.total)}</p>}
          </>
        )}

        {mode === 'view' && (
          <div className="modal__actions">
            {editable ? (
              <>
                <button type="button" className="btn btn--ghost btn--danger" onClick={() => setMode('confirmDelete')}>
                  Borrar
                </button>
                <button type="button" className="btn btn--ghost" onClick={startEdit}>
                  Editar
                </button>
              </>
            ) : (
              <p className="modal__hint">Esta venta todavía no se sincronizó; se podrá editar cuando vuelva la conexión.</p>
            )}
            <button type="button" className="btn btn--primary" onClick={onClose}>
              Cerrar
            </button>
          </div>
        )}

        {mode === 'edit' && (
          <div className="modal__actions">
            <button type="button" className="btn btn--ghost" onClick={cancelEdit} disabled={busy}>
              Cancelar
            </button>
            <button
              type="button"
              className={`btn btn--primary${busy ? ' btn--busy' : ''}`}
              onClick={() => void handleSave()}
              disabled={busy || !dirty || allRemoved}
              aria-busy={busy}
            >
              {busy ? 'Guardando' : submission.state === 'error' ? 'Reintentar' : 'Guardar cambios'}
            </button>
          </div>
        )}

        {mode === 'confirmDelete' && (
          <div className="modal__actions">
            <button type="button" className="btn btn--ghost" onClick={() => setMode('view')} disabled={busy}>
              Cancelar
            </button>
            <button
              type="button"
              className={`btn btn--primary btn--destructive${busy ? ' btn--busy' : ''}`}
              onClick={() => void handleDelete()}
              disabled={busy}
              aria-busy={busy}
            >
              {busy ? 'Borrando' : submission.state === 'error' ? 'Reintentar' : 'Borrar venta'}
            </button>
          </div>
        )}
      </footer>
    </div>
  )
}
