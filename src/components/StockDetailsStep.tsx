import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { StockDraft } from '../types/stock'
import { formatCurrency, parseDecimal, parseInteger } from '../utils/format'
import { StepIndicator } from './StepIndicator'
import { STOCK_STEP_LABELS } from './StockScanStep'
import { useBackHandler } from '../hooks/useHistoryNavigation'

type StockDetailsStepProps = {
  draft: StockDraft
  onNext: (values: { name: string; price: number; quantity: number }) => void
  onBack: () => void
  onChangeBarcode: () => void
}

type Errors = Partial<Record<'name' | 'price' | 'quantity', string>>

export function StockDetailsStep({ draft, onNext, onBack, onChangeBarcode }: StockDetailsStepProps) {
  const [name, setName] = useState(draft.name || draft.existing?.name || '')
  const [price, setPrice] = useState(() => {
    const initial = draft.price ?? draft.existing?.price
    return initial != null ? String(initial).replace('.', ',') : ''
  })
  const [quantity, setQuantity] = useState(draft.quantity != null ? String(draft.quantity) : '')
  const [touched, setTouched] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)

  useBackHandler(true, onBack)
  const quantityRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // Si el producto ya existe, lo habitual es cargar solo la cantidad.
    if (draft.existing && !draft.quantity) quantityRef.current?.focus()
    else nameRef.current?.focus()
  }, [draft.existing, draft.quantity])

  const parsedPrice = parseDecimal(price)
  const parsedQuantity = parseInteger(quantity)

  const validate = (): Errors => {
    const next: Errors = {}
    if (!name.trim()) next.name = 'Ingresá el nombre del producto.'
    if (parsedPrice == null) next.price = 'Ingresá un precio válido.'
    else if (parsedPrice <= 0) next.price = 'El precio debe ser mayor a cero.'
    if (parsedQuantity == null) next.quantity = 'Ingresá una cantidad entera.'
    else if (parsedQuantity <= 0) next.quantity = 'La cantidad debe ser mayor a cero.'
    return next
  }

  const errors: Errors = touched ? validate() : {}

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    setTouched(true)
    const next = validate()
    if (Object.keys(next).length > 0) {
      const first = next.name ? 'stock-name' : next.price ? 'stock-price' : 'stock-quantity'
      document.getElementById(first)?.focus()
      return
    }
    onNext({ name: name.trim(), price: parsedPrice as number, quantity: parsedQuantity as number })
  }

  const adjustQuantity = (delta: number) => {
    const current = parsedQuantity ?? 0
    setQuantity(String(Math.max(0, current + delta)))
    setTouched(true)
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

      <main className="stock__layout stock__layout--single">
        <StepIndicator current={2} labels={STOCK_STEP_LABELS} />

        <form className="card form" onSubmit={handleSubmit} noValidate>
          <div className="form__barcode">
            <div>
              <span className="form__barcode-label">Código de barras</span>
              <span className="form__barcode-value">{draft.barcode}</span>
            </div>
            <button type="button" className="btn btn--ghost btn--sm" onClick={onChangeBarcode}>
              Cambiar
            </button>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="stock-name">
              Nombre
            </label>
            <input
              ref={nameRef}
              id="stock-name"
              className={`field__input${errors.name ? ' field__input--error' : ''}`}
              type="text"
              autoComplete="off"
              placeholder="Nombre del producto"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'stock-name-error' : undefined}
            />
            {errors.name && (
              <p id="stock-name-error" className="field__error" role="alert">
                {errors.name}
              </p>
            )}
          </div>

          <div className="form__row">
            <div className="field">
              <label className="field__label" htmlFor="stock-price">
                Precio
              </label>
              <div className={`field__affix${errors.price ? ' field__affix--error' : ''}`}>
                <span className="field__prefix" aria-hidden="true">
                  $
                </span>
                <input
                  id="stock-price"
                  className="field__input field__input--num"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  aria-invalid={Boolean(errors.price)}
                  aria-describedby={errors.price ? 'stock-price-error' : 'stock-price-hint'}
                />
              </div>
              {errors.price ? (
                <p id="stock-price-error" className="field__error" role="alert">
                  {errors.price}
                </p>
              ) : (
                <p id="stock-price-hint" className="field__hint">
                  {parsedPrice != null && parsedPrice > 0 ? formatCurrency(parsedPrice) : 'Precio unitario de venta'}
                </p>
              )}
            </div>

            <div className="field">
              <label className="field__label" htmlFor="stock-quantity">
                Cantidad
              </label>
              <div className={`stepper${errors.quantity ? ' stepper--error' : ''}`}>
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
                  id="stock-quantity"
                  className="field__input field__input--num stepper__input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="0"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  aria-invalid={Boolean(errors.quantity)}
                  aria-describedby={errors.quantity ? 'stock-quantity-error' : 'stock-quantity-hint'}
                />
                <button
                  type="button"
                  className="stepper__btn"
                  onClick={() => adjustQuantity(1)}
                  aria-label="Sumar una unidad"
                >
                  +
                </button>
              </div>
              {errors.quantity ? (
                <p id="stock-quantity-error" className="field__error" role="alert">
                  {errors.quantity}
                </p>
              ) : (
                <p id="stock-quantity-hint" className="field__hint">
                  Unidades recibidas
                </p>
              )}
            </div>
          </div>

          <footer className="stock__footer stock__footer--inline">
            <button type="submit" className="btn btn--primary stock__next">
              Siguiente
            </button>
          </footer>
        </form>
      </main>
    </div>
  )
}
