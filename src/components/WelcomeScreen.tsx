type WelcomeScreenProps = {
  onEnter: () => void
}

export function WelcomeScreen({ onEnter }: WelcomeScreenProps) {
  return (
    <main className="screen welcome" aria-labelledby="welcome-title">
      <h1 id="welcome-title" className="welcome__title">
        La Galera
      </h1>
      <button type="button" className="btn btn--primary welcome__action" onClick={onEnter} autoFocus>
        Ingresar
      </button>
    </main>
  )
}
