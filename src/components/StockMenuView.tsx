import { useEffect, useRef } from 'react'
import { useBackHandler } from '../hooks/useHistoryNavigation'

type StockMenuViewProps = {
  onAddStock: () => void
  onViewStock: () => void
  onBack: () => void
}

export function StockMenuView({ onAddStock, onViewStock, onBack }: StockMenuViewProps) {
  const firstRef = useRef<HTMLButtonElement>(null)

  useBackHandler(true, onBack)

  useEffect(() => {
    firstRef.current?.focus()
  }, [])

  return (
    <div className="screen">
      <header className="header">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          Volver
        </button>
        <h1 className="header__title">Stock</h1>
        <span className="header__spacer" aria-hidden="true" />
      </header>

      <main className="menu menu--two" aria-label="Opciones de stock">
        <button ref={firstRef} type="button" className="tile" onClick={onAddStock}>
          <span className="tile__index" aria-hidden="true">01</span>
          <span className="tile__label">Agregar stock</span>
          <span className="tile__bar" aria-hidden="true" />
        </button>
        <button type="button" className="tile" onClick={onViewStock}>
          <span className="tile__index" aria-hidden="true">02</span>
          <span className="tile__label">Ver stock</span>
          <span className="tile__bar" aria-hidden="true" />
        </button>
      </main>
    </div>
  )
}
