const integerFormatter = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 })
const decimalFormatter = new Intl.NumberFormat('es-AR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** `9000` -> `$9.000`, `1250.5` -> `$1.250,50` */
export function formatCurrency(amount: number): string {
  const formatter = Number.isInteger(amount) ? integerFormatter : decimalFormatter
  return `$${formatter.format(amount)}`
}

export function createId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10)
  return `${prefix}_${rand}`
}

const dateTimeFormatter = new Intl.DateTimeFormat('es-AR', { dateStyle: 'medium', timeStyle: 'short' })

export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : dateTimeFormatter.format(date)
}

/** Acepta `4.750,50`, `4750.50` o `4750` y devuelve el número, o `null` si no es válido. */
export function parseDecimal(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  let normalized: string
  if (trimmed.includes(',')) {
    // Con coma: la coma es decimal y los puntos son de miles.
    normalized = trimmed.replace(/\./g, '').replace(',', '.')
  } else if (/^\d{1,3}(\.\d{3})+$/.test(trimmed)) {
    // Solo puntos agrupando de a tres: separador de miles (`4.750` -> 4750).
    normalized = trimmed.replace(/\./g, '')
  } else {
    normalized = trimmed
  }
  const n = Number(normalized)
  return Number.isFinite(n) ? n : null
}

export function parseInteger(value: string): number | null {
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  return Number(trimmed)
}
