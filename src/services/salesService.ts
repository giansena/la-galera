import type {
  Product,
  SaleMovement,
  SaleMovementPayload,
  SalesKpis,
  SalesKpiValue,
  SubmitSaleResult,
} from '../types/sale'
import { formatCurrency, formatDateTime, parseDecimal } from '../utils/format'
import { findInCatalog } from './catalog'
import { generateDemoSales } from './demoSales'
import { getStockRecord } from './stockService'

/* ==========================================================================
   Catálogo
   Resuelve primero contra el stock local (precios actualizados desde el
   módulo Stock) y luego contra el catálogo base. Reemplazar por una llamada
   a la API / SQL (p. ej. `GET /productos?barcode=...`) manteniendo la firma.
   ========================================================================== */

const LOOKUP_LATENCY_MS = 120

export async function lookupProductByBarcode(code: string): Promise<Product | null> {
  const normalized = code.trim()
  if (!normalized) return null
  await new Promise((resolve) => setTimeout(resolve, LOOKUP_LATENCY_MS))

  const record = getStockRecord(normalized)
  if (record) {
    return { id: record.productId, barcode: record.barcode, name: record.name, price: record.price }
  }
  return findInCatalog(normalized)
}

/* ==========================================================================
   Correlativo local de borradores
   ========================================================================== */

const DRAFT_SEQ_KEY = 'la_galera_sale_draft_seq_v1'

function formatDraftId(seq: number): string {
  return `B-${String(seq).padStart(5, '0')}`
}

export function parseSaleNumber(draftId: string): number {
  const n = Number(draftId.replace(/\D/g, ''))
  return Number.isFinite(n) ? n : 0
}

function readDraftSeq(): number {
  try {
    return Number(window.localStorage.getItem(DRAFT_SEQ_KEY) ?? '0')
  } catch {
    return 0
  }
}

function writeDraftSeq(seq: number): void {
  try {
    window.localStorage.setItem(DRAFT_SEQ_KEY, String(seq))
  } catch {
    // Sin storage: el correlativo no persiste.
  }
}

export function nextSaleDraftId(): string {
  ensureDemoSales()
  let seq = readDraftSeq() + 1
  if (!Number.isFinite(seq) || seq < 1) seq = (Date.now() % 100000) + 1
  writeDraftSeq(seq)
  return formatDraftId(seq)
}

/* ==========================================================================
   Persistencia de movimientos
   Implementación actual: cola local en localStorage.
   Para conectar al backend, implementar `SalesGateway.submit` con `fetch`
   hacia la tabla `ventas` y dejar la cola solo como respaldo offline.
   ========================================================================== */

export interface SalesGateway {
  submit(payload: SaleMovementPayload): Promise<SubmitSaleResult>
  list(): Promise<SaleMovement[]>
}

type QueuedMovement = SaleMovementPayload & { queuedAt: string; saleId: string }

const QUEUE_KEY = 'la_galera_sale_queue_v1'
const DEMO_KEY = 'la_galera_sales_demo_v1'

/**
 * Datos de ejemplo: se siembran una sola vez cuando no hay ninguna venta
 * registrada y conviven con las ventas reales. Poner en `false` (o borrar la
 * clave `la_galera_sales_demo_v1`) para operar solo con datos reales.
 */
const DEMO_SALES_ENABLED = true

function readDemoSales(): SaleMovement[] {
  try {
    const raw = window.localStorage.getItem(DEMO_KEY)
    return raw ? (JSON.parse(raw) as SaleMovement[]) : []
  } catch {
    return []
  }
}

function ensureDemoSales(): SaleMovement[] {
  if (!DEMO_SALES_ENABLED) return []
  const existing = readDemoSales()
  if (existing.length > 0) return existing
  try {
    if (window.localStorage.getItem(DEMO_KEY) !== null || readQueue().length > 0) return []
    const demo = generateDemoSales()
    window.localStorage.setItem(DEMO_KEY, JSON.stringify(demo))
    // Las ventas reales continúan la numeración después de las de ejemplo.
    const lastNumber = demo.at(-1)?.saleNumber ?? 0
    if (readDraftSeq() < lastNumber) writeDraftSeq(lastNumber)
    return demo
  } catch {
    return []
  }
}

function queuedToMovement(q: QueuedMovement): SaleMovement {
  return {
    saleId: q.saleId,
    saleNumber: parseSaleNumber(q.saleDraftId),
    saleDraftId: q.saleDraftId,
    lines: q.lines,
    itemCount: q.itemCount,
    total: q.total,
    createdAt: q.createdAt,
    status: 'queued',
  }
}

function readQueue(): QueuedMovement[] {
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY)
    return raw ? (JSON.parse(raw) as QueuedMovement[]) : []
  } catch {
    return []
  }
}

function writeQueue(queue: QueuedMovement[]): void {
  window.localStorage.setItem(QUEUE_KEY, JSON.stringify(queue))
}

export const localQueueGateway: SalesGateway = {
  async submit(payload) {
    await new Promise((resolve) => setTimeout(resolve, 350))
    try {
      const queue = readQueue()
      const saleId = `LOCAL-${Date.now().toString(36).toUpperCase()}`
      queue.push({ ...payload, saleId, queuedAt: new Date().toISOString() })
      writeQueue(queue)
      return { ok: true, saleId, queued: true }
    } catch {
      return { ok: false, error: 'No se pudo guardar el movimiento en este dispositivo.' }
    }
  },

  async list() {
    await new Promise((resolve) => setTimeout(resolve, 120))
    const demo = ensureDemoSales()
    const queued = readQueue().map(queuedToMovement)
    return [...demo, ...queued].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  },
}

let activeGateway: SalesGateway = localQueueGateway

/** Permite inyectar el gateway real (API/SQL) sin tocar las vistas. */
export function setSalesGateway(gateway: SalesGateway): void {
  activeGateway = gateway
}

export function submitSaleMovement(payload: SaleMovementPayload): Promise<SubmitSaleResult> {
  return activeGateway.submit(payload)
}

export function getQueuedMovements(): ReadonlyArray<QueuedMovement> {
  return readQueue()
}

/** Ventas confirmadas, de la más reciente a la más antigua. */
export function listSalesMovements(): Promise<SaleMovement[]> {
  return activeGateway.list()
}

/* ==========================================================================
   KPIs (Control)
   Regla de ventanas: todas son móviles y se evalúan en la zona horaria local.
   - today:      desde las 00:00 de hoy hasta ahora.
   - last7Days:  hoy y los 6 días anteriores completos (desde las 00:00).
   - last30Days: hoy y los 29 días anteriores completos. "Último mes" usa esta
                 ventana móvil de 30 días, no el mes calendario.
   ========================================================================== */

export const KPI_WINDOWS = { last7Days: 7, last30Days: 30 } as const

function startOfLocalDay(date: Date, daysBack = 0): number {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - daysBack)
  return d.getTime()
}

function sumSince(movements: ReadonlyArray<SaleMovement>, since: number, until: number): SalesKpiValue {
  let total = 0
  let count = 0
  for (const m of movements) {
    const t = new Date(m.createdAt).getTime()
    if (t >= since && t <= until) {
      total += m.total
      count += 1
    }
  }
  return { total, count }
}

export function computeSalesKpis(movements: ReadonlyArray<SaleMovement>, now: Date = new Date()): SalesKpis {
  const until = now.getTime()
  return {
    today: sumSince(movements, startOfLocalDay(now), until),
    last7Days: sumSince(movements, startOfLocalDay(now, KPI_WINDOWS.last7Days - 1), until),
    last30Days: sumSince(movements, startOfLocalDay(now, KPI_WINDOWS.last30Days - 1), until),
  }
}

/* ==========================================================================
   Búsqueda y paginación (Control)
   ========================================================================== */

export const SALES_PAGE_SIZE = 20

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

function amountsEqual(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.005
}

export function saleMatchesQuery(sale: SaleMovement, rawQuery: string): boolean {
  const query = normalizeText(rawQuery)
  if (!query) return true

  // Número de venta: "venta #42", "#42", "42", "B-00042".
  const numberMatch = query.match(/^(?:venta\s*)?#?\s*(?:b-?)?0*(\d+)$/)
  if (numberMatch && Number(numberMatch[1]) === sale.saleNumber) return true

  // Monto total o precio unitario (acepta 9.500, 9500, $9.500, 4.750,50).
  const amount = parseDecimal(rawQuery.replace(/^\s*\$/, ''))
  if (amount != null) {
    if (amountsEqual(sale.total, amount)) return true
    if (sale.lines.some((l) => amountsEqual(l.unitPrice, amount) || amountsEqual(l.lineTotal, amount))) return true
  }

  // Texto libre: nombres, códigos de barras, montos formateados y fecha legible.
  const haystack = [
    `venta #${sale.saleNumber}`,
    sale.saleDraftId,
    formatCurrency(sale.total),
    formatDateTime(sale.createdAt),
    ...sale.lines.flatMap((l) => [l.name, l.barcode, formatCurrency(l.unitPrice)]),
  ]
    .map(normalizeText)
    .join(' | ')

  const digits = query.replace(/\D/g, '')
  if (digits.length >= 4 && sale.lines.some((l) => l.barcode.includes(digits))) return true

  return haystack.includes(query)
}

export function filterSalesMovements(movements: ReadonlyArray<SaleMovement>, query: string): SaleMovement[] {
  const trimmed = query.trim()
  if (!trimmed) return [...movements]
  return movements.filter((m) => saleMatchesQuery(m, trimmed))
}

export function paginateSales<T>(items: ReadonlyArray<T>, visibleCount: number): { visible: T[]; hasMore: boolean } {
  return { visible: items.slice(0, visibleCount), hasMore: items.length > visibleCount }
}
