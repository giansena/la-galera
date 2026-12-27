import { useEffect, useRef, useState } from 'react'
import { updateStockItem } from '../services/stockService'
import type { StockRecord, UpdateStockResult } from '../types/stock'
import { formatCurrency, formatDateTime, parseDecimal, parseInteger } from '../utils/format'
import { getStockPriority, STOCK_PRIORITY_META } from '../utils/stockPriority'

type Submission =
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'saved' }
  | { state: 'error'; message: string }

type StockItemDetailViewProps = {
  record: StockRecord
  onBack: () => void
  onSaved: (record: StockRecord) => void
}

export function StockItemDetailView({ record, onBack, onSaved }: StockItemDetailViewProps) {
  const [price, setPrice] = useState(String(record.price).replace('.', ','))
  const [quantity, setQuantity] = useState(String(record.quantity))
  const [touched, setTouched] = useState(false)
  const [submission, setSubmission] = useState<Submission>({ state: 'idle' })
  const quantityRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    quantityRef.current?.focus()
    quantityRef.current?.select()
  }, [])

  const parsedPrice = parseDecimal(price)
  const parsedQuantity = parseInteger(quantity)

  const priceError =
    parsedPrice == null ? 'Ingresá un precio válido.' : parsedPrice <= 0 ? 'El precio debe ser mayor a cero.' : null
  const quantityError = parsedQuantity == null ? 'Ingresá una cantidad entera (0 o más).' : null
  const showPriceError = touched && priceError
  const showQuantityError = touched && quantityError

  const dirty = parsedPrice !== record.price || parsedQuantity !== record.quantity
  const busy = submission.state === 'saving'
  const priority = getStockPriority(record.quantity)
  const nextPriority = parsedQuantity != null ? getStockPriority(parsedQuantity) : priority

  const handleSave = async () => {
    setTouched(true)
    if (priceError || quantityError || busy) return
    setSubmission({ state: 'saving' })
    let result: UpdateStockResult
    try {
      result = await updateStockItem(record.productId, {
        price: parsedPrice as number,
        quantity: parsedQuantity as number,
      })
    } catch {
      result = { ok: false, error: 'Ocurrió un error inesperado al guardar.' }
    }
    if (result.ok) {
      setSubmission({ state: 'saved' })
      onSaved(result.record)
    } else {
      setSubmission({ state: 'error', message: result.error })
    }
  }

  const adjustQuantity = (delta: number) => {
    const current = parsedQuantity ?? 0
    setQuantity(String(Math.max(0, current + delta)))
    setTouched(true)
    setSubmission((s) => (s.state === 'saved' ? { state: 'idle' } : s))
  }

  const handleFieldChange = () => {
    setSubmission((s) => (s.state === 'saved' ? { state: 'idle' } : s))
  }

  return (
    <div className="screen stock">
      <header className="header">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack} disabled={busy}>
          Volver
        </button>
        <h1 className="header__title">Detalle de stock</h1>
        <span className="header__spacer" aria-hidden="true" />
      </header>

      <main className="stock__layout stock__layout--single">
        <section className="card review" aria-label="Detalle del producto">
          <dl className="review__list">
            <div className="review__row">
              <dt className="review__label">Código de barras</dt>
              <dd className="review__value review__value--mono">{record.barcode}</dd>
            </div>
            <div className="review__row">
              <dt className="review__label">Nombre</dt>
              <dd className="review__value">{record.name}</dd>
            </div>

            <div className="review__row review__row--edit">
              <dt className="review__label">
                <label htmlFor="detail-price">Precio</label>
              </dt>
              <dd className="review__value review__value--field">
                <div className={`field__affix${showPriceError ? ' field__affix--error' : ''}`}>
                  <span className="field__prefix" aria-hidden="true">
                    $
                  </span>
                  <input
                    id="detail-price"
                    className="field__input field__input--num"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={price}
                    onChange={(e) => {
                      setPrice(e.target.value)
                      handleFieldChange()
                    }}
                    aria-invalid={Boolean(showPriceError)}
                    aria-describedby="detail-price-hint"
                  />
                </div>
                <span id="detail-price-hint" className={showPriceError ? 'field__error' : 'field__hint'}>
                  {showPriceError
                    ? priceError
                    : parsedPrice != null && parsedPrice !== record.price
                      ? `antes: ${formatCurrency(record.price)}`
                      : 'Precio unitario de venta'}
                </span>
              </dd>
            </div>

            <div className="review__row review__row--edit">
              <dt className="review__label">
                <label htmlFor="detail-quantity">Cantidad</label>
              </dt>
              <dd className="review__value review__value--field">
                <div className={`stepper${showQuantityError ? ' stepper--error' : ''}`}>
                  <button
                    type="button"
                    className="stepper__btn"
                    onClick={() => adjustQuantity(-1)}
                    disabled={(parsedQuantity ?? 0) <= 0}
                    aria-label="Restar una unidad"
                  >
                    −
                  </button>
                  <input
                    ref={quantityRef}
                    id="detail-quantity"
                    className="field__input field__input--num stepper__input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    value={quantity}
                    onChange={(e) => {
                      setQuantity(e.target.value)
                      handleFieldChange()
                    }}
                    aria-invalid={Boolean(showQuantityError)}
                    aria-describedby="detail-quantity-hint"
                  />
                  <button type="button" className="stepper__btn" onClick={() => adjustQuantity(1)} aria-label="Sumar una unidad">
                    +
                  </button>
                </div>
                <span id="detail-quantity-hint" className={showQuantityError ? 'field__error' : 'field__hint'}>
                  {showQuantityError
                    ? quantityError
                    : parsedQuantity != null && parsedQuantity !== record.quantity
                      ? `antes: ${record.quantity} en stock`
                      : 'Unidades en stock'}
                </span>
              </dd>
            </div>

            <div className="review__row">
              <dt className="review__label">Registro</dt>
              <dd className="review__value">
                <span className={`priority-tag priority-tag--${nextPriority}`}>
                  {STOCK_PRIORITY_META[nextPriority].label}
                </span>
                <span className="review__hint">
                  {record.updatedAt ? `Actualizado ${formatDateTime(record.updatedAt)}` : 'Sin movimientos registrados'}
                </span>
              </dd>
            </div>
          </dl>

          {submission.state === 'error' && (
            <p className="summary__error" role="alert">
              {submission.message}
            </p>
          )}

          {submission.state === 'saved' && (
            <p className="review__saved" role="status">
              Cambios guardados.
            </p>
          )}

          <footer className="stock__footer stock__footer--split">
            <button type="button" className="btn btn--ghost" onClick={onBack} disabled={busy}>
              Volver al listado
            </button>
            <button
              type="button"
              className={`btn btn--primary stock__next${busy ? ' btn--busy' : ''}`}
              onClick={() => void handleSave()}
              disabled={busy || !dirty}
              aria-busy={busy}
            >
              {busy ? 'Guardando' : submission.state === 'error' ? 'Reintentar' : 'Guardar cambios'}
            </button>
          </footer>
        </section>
      </main>
    </div>
  )
}
