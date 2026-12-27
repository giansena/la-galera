import { useEffect, useRef, type MouseEvent } from 'react'
import type { SaleMovement } from '../types/sale'
import { formatCurrency, formatDateTime } from '../utils/format'

type SaleDetailModalProps = {
  sale: SaleMovement | null
  onClose: () => void
}

const STATUS_LABEL: Record<SaleMovement['status'], string> = {
  queued: 'Pendiente de sincronizar',
  synced: 'Sincronizada',
  demo: 'Dato de ejemplo',
}

export function SaleDetailModal({ sale, onClose }: SaleDetailModalProps) {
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
      {sale && (
        <div className="modal__panel">
          <header className="modal__header">
            <div>
              <p className="modal__eyebrow">Venta número</p>
              <h2 id="sale-detail-title" className="modal__title">
                #{sale.saleNumber}
              </h2>
            </div>
            <button type="button" className="modal__close" onClick={onClose} aria-label="Cerrar detalle" autoFocus>
              <span aria-hidden="true" />
            </button>
          </header>

          <p className="modal__meta">
            <span>{formatDateTime(sale.createdAt)}</span>
            <span className={`sale-status sale-status--${sale.status}`}>{STATUS_LABEL[sale.status]}</span>
          </p>

          <ol className="lines modal__lines">
            {sale.lines.map((line) => (
              <li key={line.productId} className="line">
                <div className="line__info">
                  <span className="line__name">{line.name}</span>
                  <span className="line__meta">
                    {line.quantity > 1 ? `${line.quantity} × ${formatCurrency(line.unitPrice)}` : line.barcode}
                  </span>
                </div>
                <span className="line__amount">{formatCurrency(line.lineTotal)}</span>
              </li>
            ))}
          </ol>

          <footer className="modal__footer">
            <div className="summary__row">
              <span className="summary__label">Ítems</span>
              <span className="summary__count">{sale.itemCount}</span>
            </div>
            <div className="summary__row summary__row--total">
              <span className="summary__label">Total</span>
              <span className="summary__total modal__total">{formatCurrency(sale.total)}</span>
            </div>
            <button type="button" className="btn btn--ghost modal__action" onClick={onClose}>
              Cerrar
            </button>
          </footer>
        </div>
      )}
    </dialog>
  )
}
