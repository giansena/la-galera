/**
 * Criterios de prioridad de stock. Ajustar estos umbrales según el negocio:
 *  - `critical`: cantidad <= critical  (urgente / stock crítico)
 *  - `moderate`: cantidad <= moderate  (stock moderado)
 *  - resto: preocupación menor
 */
export const STOCK_PRIORITY_THRESHOLDS = {
  critical: 3,
  moderate: 10,
} as const

export type StockPriority = 'critical' | 'moderate' | 'minor'

export const STOCK_PRIORITY_ORDER: ReadonlyArray<StockPriority> = ['critical', 'moderate', 'minor']

export const STOCK_PRIORITY_META: Record<StockPriority, { label: string; range: string }> = {
  critical: {
    label: 'Stock crítico',
    range: `0 a ${STOCK_PRIORITY_THRESHOLDS.critical} unidades`,
  },
  moderate: {
    label: 'Stock moderado',
    range: `${STOCK_PRIORITY_THRESHOLDS.critical + 1} a ${STOCK_PRIORITY_THRESHOLDS.moderate} unidades`,
  },
  minor: {
    label: 'Preocupación menor',
    range: `más de ${STOCK_PRIORITY_THRESHOLDS.moderate} unidades`,
  },
}

export function getStockPriority(quantity: number): StockPriority {
  if (quantity <= STOCK_PRIORITY_THRESHOLDS.critical) return 'critical'
  if (quantity <= STOCK_PRIORITY_THRESHOLDS.moderate) return 'moderate'
  return 'minor'
}
