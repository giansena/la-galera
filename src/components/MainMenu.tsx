import { useOnlineStatus } from '../hooks/useOnlineStatus'

export type ModuleId = 'venta' | 'stock' | 'control'

export const MODULES: ReadonlyArray<{ id: ModuleId; label: string }> = [
  { id: 'venta', label: 'Venta' },
  { id: 'stock', label: 'Stock' },
  { id: 'control', label: 'Control' },
]

type MainMenuProps = {
  onSelect: (module: ModuleId) => void
}

export function MainMenu({ onSelect }: MainMenuProps) {
  const online = useOnlineStatus()

  return (
    <div className="screen">
      <header className="header">
        <h1 className="header__brand">La Galera</h1>
        <span
          className={`status${online ? '' : ' status--offline'}`}
          role="status"
          aria-live="polite"
        >
          <span className="status__dot" aria-hidden="true" />
          {online ? 'En línea' : 'Sin conexión'}
        </span>
      </header>

      <main className="menu" aria-label="Módulos">
        {MODULES.map((module, index) => (
          <button
            key={module.id}
            type="button"
            className="tile"
            onClick={() => onSelect(module.id)}
            style={{ animationDelay: `${index * 60}ms` }}
          >
            <span className="tile__index" aria-hidden="true">
              {String(index + 1).padStart(2, '0')}
            </span>
            <span className="tile__label">{module.label}</span>
            <span className="tile__bar" aria-hidden="true" />
          </button>
        ))}
      </main>
    </div>
  )
}
