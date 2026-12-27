import type { SaleMovement, SaleMovementLine } from '../types/sale'
import { MOCK_CATALOG } from './catalog'

/**
 * Ventas de ejemplo para que Control tenga datos realistas antes de la primera
 * venta real. Se generan de forma determinista (misma semilla => mismas ventas)
 * relativas a la fecha en que se siembran, cubriendo los últimos 40 días.
 */

const DEMO_DAYS = 40
const SEED = 20261227

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function generateDemoSales(now: Date = new Date()): SaleMovement[] {
  const rand = mulberry32(SEED)
  const pick = <T>(arr: ReadonlyArray<T>) => arr[Math.floor(rand() * arr.length)]
  const sales: SaleMovement[] = []

  for (let dayOffset = DEMO_DAYS - 1; dayOffset >= 0; dayOffset--) {
    // Hoy siempre tiene al menos dos ventas para que el KPI "Hoy" sea visible.
    const count = dayOffset === 0 ? 2 : Math.floor(rand() * 4)
    const hours: number[] = []
    for (let i = 0; i < count; i++) hours.push(9 + Math.floor(rand() * 11))
    hours.sort((a, b) => a - b)

    for (const hour of hours) {
      const date = new Date(now)
      date.setDate(date.getDate() - dayOffset)
      date.setHours(hour, Math.floor(rand() * 60), Math.floor(rand() * 60), 0)
      if (date > now) date.setTime(now.getTime() - 60_000)

      const lineCount = 1 + Math.floor(rand() * 3)
      const chosen = new Map<string, SaleMovementLine>()
      for (let i = 0; i < lineCount; i++) {
        const product = pick(MOCK_CATALOG)
        const existing = chosen.get(product.id)
        const quantity = (existing?.quantity ?? 0) + 1 + (rand() < 0.3 ? 1 : 0)
        chosen.set(product.id, {
          productId: product.id,
          barcode: product.barcode,
          name: product.name,
          unitPrice: product.price,
          quantity,
          lineTotal: product.price * quantity,
        })
      }
      const lines = Array.from(chosen.values())
      sales.push({
        saleId: '',
        saleNumber: 0,
        saleDraftId: '',
        lines,
        itemCount: lines.reduce((s, l) => s + l.quantity, 0),
        total: lines.reduce((s, l) => s + l.lineTotal, 0),
        createdAt: date.toISOString(),
        status: 'demo',
      })
    }
  }

  sales.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  return sales.map((sale, index) => {
    const saleNumber = index + 1
    return {
      ...sale,
      saleNumber,
      saleDraftId: `B-${String(saleNumber).padStart(5, '0')}`,
      saleId: `DEMO-${String(saleNumber).padStart(4, '0')}`,
    }
  })
}
