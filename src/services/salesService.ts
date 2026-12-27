import type {
  DeleteSaleResult,
  Product,
  SaleLineUpdate,
  SaleMovement,
  SaleMovementPayload,
  SalesKpis,
  SubmitSaleResult,
  UpdateSaleResult,
} from '../types/sale'
import { api, ApiError, readLocalJson, writeLocalJson } from './api'

/* ==========================================================================
   Venta / Control — conectado a la API sobre Azure SQL.
   - GET  /api/products/:barcode  → lookup en el escáner
   - POST /api/sales              → sp_RecordSale (devuelve sale_id real)
   - GET  /api/sales              → paginado de 20 + búsqueda (Control)
   - PATCH/DELETE /api/sales/:id  → sp_UpdateSale / sp_DeleteSale (Control → Editar / Borrar)
   - GET  /api/control/kpis       → vw_ControlKPIs (hora Argentina -03:00)
   La cola local (localStorage) es solo respaldo ante caída del servidor.
   ========================================================================== */

type ApiProduct = { id: string; barcode: string; name: string; price: number; quantity: number }

export async function lookupProductByBarcode(code: string): Promise<Product | null> {
  const normalized = code.trim()
  if (!normalized) return null
  try {
    const p = await api.get<ApiProduct>(`/products/${encodeURIComponent(normalized)}`)
    return { id: p.id, barcode: p.barcode, name: p.name, price: p.price }
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null
    throw err
  }
}

/* ==========================================================================
   Correlativo local del borrador (solo mientras se arma la venta).
   El número definitivo es el `sale_id` que devuelve POST /api/sales.
   ========================================================================== */

const DRAFT_SEQ_KEY = 'la_galera_sale_draft_seq_v1'

function formatDraftId(seq: number): string {
  return `B-${String(seq).padStart(5, '0')}`
}

export function parseSaleNumber(id: string): number {
  const n = Number(id.replace(/\D/g, ''))
  return Number.isFinite(n) ? n : 0
}

export function nextSaleDraftId(): string {
  let seq = Number(readLocalJson<string | number>(DRAFT_SEQ_KEY, 0)) + 1
  if (!Number.isFinite(seq) || seq < 1) seq = (Date.now() % 100000) + 1
  writeLocalJson(DRAFT_SEQ_KEY, seq)
  return formatDraftId(seq)
}

/* ==========================================================================
   Envío de ventas
   ========================================================================== */

type ApiSaleResponse = {
  saleId: string
  saleNumber: number
  total: number
  itemCount: number
  paymentMethod: string
  status: string
  createdAt: string
}

type QueuedMovement = SaleMovementPayload & { queuedAt: string; localId: string }

const QUEUE_KEY = 'la_galera_sale_queue_v2'

function readQueue(): QueuedMovement[] {
  return readLocalJson<QueuedMovement[]>(QUEUE_KEY, [])
}

function writeQueue(queue: QueuedMovement[]): boolean {
  return writeLocalJson(QUEUE_KEY, queue)
}

function postSale(payload: SaleMovementPayload): Promise<ApiSaleResponse> {
  return api.post<ApiSaleResponse>('/sales', {
    lines: payload.lines.map((l) => ({ productId: Number(l.productId), quantity: l.quantity })),
    paymentMethod: 'EFECTIVO',
    createdAt: payload.createdAt,
    source: payload.source,
    draftId: payload.saleDraftId,
  })
}

export interface SalesGateway {
  submit(payload: SaleMovementPayload): Promise<SubmitSaleResult>
}

export const apiSalesGateway: SalesGateway = {
  async submit(payload) {
    try {
      const sale = await postSale(payload)
      return { ok: true, saleId: sale.saleId, queued: false }
    } catch (err) {
      if (err instanceof ApiError && !err.isUnavailable) {
        return { ok: false, error: err.message }
      }
      // Sin servidor: encolar localmente para sincronizar después.
      const queue = readQueue()
      const localId = `LOCAL-${Date.now().toString(36).toUpperCase()}`
      queue.push({ ...payload, localId, queuedAt: new Date().toISOString() })
      if (!writeQueue(queue)) return { ok: false, error: 'Sin conexión y no se pudo guardar la venta en este dispositivo.' }
      return { ok: true, saleId: localId, queued: true }
    }
  },
}

let activeGateway: SalesGateway = apiSalesGateway

/** Permite inyectar otro gateway (tests, modo demo) sin tocar las vistas. */
export function setSalesGateway(gateway: SalesGateway): void {
  activeGateway = gateway
}

export function submitSaleMovement(payload: SaleMovementPayload): Promise<SubmitSaleResult> {
  return activeGateway.submit(payload)
}

export function getQueuedMovements(): ReadonlyArray<QueuedMovement> {
  return readQueue()
}

/**
 * Reintenta registrar las ventas encoladas offline (en orden, con su hora original).
 * Devuelve cuántas se sincronizaron; se detiene en el primer fallo de red.
 */
export async function syncQueuedSales(): Promise<number> {
  const queue = readQueue()
  if (queue.length === 0) return 0
  let synced = 0
  const remaining = [...queue]
  for (const movement of queue) {
    try {
      await postSale(movement)
      remaining.shift()
      synced += 1
    } catch (err) {
      if (err instanceof ApiError && !err.isUnavailable) {
        // Rechazada por negocio (p. ej. sin stock): se descarta para no bloquear la cola.
        remaining.shift()
        continue
      }
      break
    }
  }
  writeQueue(remaining)
  return synced
}

function queuedToMovement(q: QueuedMovement): SaleMovement {
  return {
    saleId: q.localId,
    saleNumber: parseSaleNumber(q.saleDraftId),
    saleDraftId: q.saleDraftId,
    lines: q.lines,
    itemCount: q.itemCount,
    total: q.total,
    createdAt: q.createdAt,
    status: 'queued',
  }
}

/* ==========================================================================
   Listado paginado + búsqueda (Control)
   ========================================================================== */

export const SALES_PAGE_SIZE = 20

type ApiSalesPage = {
  page: number
  pageSize: number
  total: number
  hasMore: boolean
  items: ApiSale[]
}

export type SalesPage = { items: SaleMovement[]; total: number; hasMore: boolean; page: number }

type ApiSale = ApiSaleResponse & { lines: SaleMovement['lines'] }

function apiSaleToMovement(s: ApiSale): SaleMovement {
  return {
    saleId: s.saleId,
    saleNumber: s.saleNumber,
    saleDraftId: `#${s.saleNumber}`,
    lines: s.lines,
    itemCount: s.itemCount,
    total: s.total,
    createdAt: s.createdAt,
    status: 'synced',
  }
}

export async function fetchSalesPage(page: number, query = ''): Promise<SalesPage> {
  const data = await api.get<ApiSalesPage>('/sales', { page, pageSize: SALES_PAGE_SIZE, q: query.trim() || undefined })
  const items: SaleMovement[] = data.items.map(apiSaleToMovement)
  // Las ventas pendientes de sincronizar se muestran primero, solo en la primera página sin filtro.
  const pending = page === 1 && !query.trim() ? readQueue().map(queuedToMovement).reverse() : []
  return { items: [...pending, ...items], total: data.total + pending.length, hasMore: data.hasMore, page: data.page }
}

/* ==========================================================================
   Edición y anulación de ventas (Control). Solo para ventas ya sincronizadas.
   ========================================================================== */

function describeFailure(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    return err.isUnavailable ? 'Sin conexión con el servidor. Reintentá cuando vuelva la señal.' : err.message
  }
  return fallback
}

/** Reemplaza la composición de la venta; el stock y los KPIs se recalculan en SQL. */
export async function updateSale(saleId: string, lines: SaleLineUpdate[]): Promise<UpdateSaleResult> {
  try {
    const sale = await api.patch<ApiSale>(`/sales/${encodeURIComponent(saleId)}`, {
      lines: lines.map((l) => ({ productId: Number(l.productId), quantity: l.quantity })),
    })
    return { ok: true, sale: apiSaleToMovement(sale) }
  } catch (err) {
    return { ok: false, error: describeFailure(err, 'No se pudo actualizar la venta.') }
  }
}

type ApiDeletedSale = { saleId: string; status: string; restoredQty: number }

/** Anula la venta (status VOIDED) y repone el stock de sus ítems. */
export async function deleteSale(saleId: string): Promise<DeleteSaleResult> {
  try {
    const r = await api.delete<ApiDeletedSale>(`/sales/${encodeURIComponent(saleId)}`)
    return { ok: true, saleId: r.saleId, restoredQty: r.restoredQty }
  } catch (err) {
    return { ok: false, error: describeFailure(err, 'No se pudo borrar la venta.') }
  }
}

/* ==========================================================================
   KPIs (Control) — calculados en SQL (vw_ControlKPIs) en hora Argentina.
   ========================================================================== */

export const KPI_WINDOWS = { last7Days: 7, last30Days: 30 } as const

type ApiKpis = SalesKpis & { todayDate: string | null; timeZone: string }

export async function fetchSalesKpis(): Promise<SalesKpis> {
  const k = await api.get<ApiKpis>('/control/kpis')
  return { today: k.today, last7Days: k.last7Days, last30Days: k.last30Days }
}
