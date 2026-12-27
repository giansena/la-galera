type StepIndicatorProps = {
  current: 1 | 2 | 3
  labels: readonly [string, string, string]
}

export function StepIndicator({ current, labels }: StepIndicatorProps) {
  return (
    <ol className="steps" aria-label={`Paso ${current} de ${labels.length}`}>
      {labels.map((label, i) => {
        const n = i + 1
        const state = n < current ? 'done' : n === current ? 'current' : 'todo'
        return (
          <li key={label} className={`steps__item steps__item--${state}`} aria-current={n === current ? 'step' : undefined}>
            <span className="steps__num" aria-hidden="true">
              {n}
            </span>
            <span className="steps__label">{label}</span>
          </li>
        )
      })}
    </ol>
  )
}
