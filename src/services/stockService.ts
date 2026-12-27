import type {
  DeleteStockResult,
  SaveStockResult,
  StockEntryPayload,
  StockItemUpdates,
  StockRecord,
  UpdateStockResult,
} from '../types/stock'
import { api, ApiError, readLocalJson, writeLocalJson } from './api'

/* ==========================================================================
   Stock — conectado a la API (/api/products, /api/stock) sobre Azure SQL.
   La cola local (localStorage) se usa solo como respaldo cuando el servidor
   no responde; se reintenta con `syncQueuedStockEntries()` al volver online.
   ========================================================================== */

/** Fila de producto tal como la devuelve la API (GET /api/products/:barcode, vw_StockPriority). */
export type ApiProduct = {
  id: string
  barcode: string
  name: string
  category: string | null
  price: number
  quantity: number
  updatedAt: string | null
  priority?: 'URGENTE' | 'MODERADO' | 'MENOR'
  priorityOrder?: number
  movementId?: string
}

export function apiProductToRecord(p: ApiProduct): StockRecord {
  return { productId: p.id, barcode: p.barcode, name: p.name, price: p.price, quantity: p.quantity, updatedAt: p.updatedAt }
}

/** Devuelve el producto si ya existe en la base para precargar nombre/precio en el alta. */
export async function findProductByBarcode(code: string): Promise<StockRecord | null> {
  const barcode = code.trim()
  if (!barcode) return null
  try {
    const product = await api.get<ApiProduct>(`/products/${encodeURIComponent(barcode)}`)
    return apiProductToRecord(product)
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null
    throw err
  }
}

export interface StockGateway {
  save(payload: StockEntryPayload): Promise<SaveStockResult>
  list(query?: string): Promise<StockRecord[]>
  update(productId: string, updates: StockItemUpdates): Promise<UpdateStockResult>
  remove(productId: string): Promise<DeleteStockResult>
}

type QueuedEntry = StockEntryPayload & { entryId: string; queuedAt: string }

const STOCK_QUEUE_KEY = 'la_galera_stock_queue_v2'

function readQueue(): QueuedEntry[] {
  return readLocalJson<QueuedEntry[]>(STOCK_QUEUE_KEY, [])
}

function writeQueue(queue: QueuedEntry[]): boolean {
  return writeLocalJson(STOCK_QUEUE_KEY, queue)
}

async function postStockEntry(payload: StockEntryPayload): Promise<StockRecord> {
  const product = await api.post<ApiProduct>('/stock', {
    barcode: payload.barcode,
    name: payload.name,
    price: payload.price,
    quantity: payload.quantity,
    notes: `Ingreso desde PWA Agregar stock (${payload.createdAt})`,
  })
  return apiProductToRecord(product)
}

export const apiStockGateway: StockGateway = {
  async save(payload) {
    try {
      const record = await postStockEntry(payload)
      return { ok: true, record, queued: false }
    } catch (err) {
      if (err instanceof ApiError && !err.isUnavailable) {
        return { ok: false, error: err.message }
      }
      // Sin servidor: guardar en la cola local y reflejar el estado estimado.
      const queue = readQueue()
      queue.push({ ...payload, entryId: `local-${Date.now().toString(36)}`, queuedAt: new Date().toISOString() })
      if (!writeQueue(queue)) {
        return { ok: false, error: 'Sin conexión y no se pudo guardar el ingreso en este dispositivo.' }
      }
      const record: StockRecord = {
        productId: payload.previous?.productId ?? `pending-${payload.barcode}`,
        barcode: payload.barcode,
        name: payload.name,
        price: payload.price,
        quantity: (payload.previous?.quantity ?? 0) + payload.quantity,
        updatedAt: null,
      }
      return { ok: true, record, queued: true }
    }
  },

  async list(query) {
    const products = await api.get<ApiProduct[]>('/stock/priority', { q: query?.trim() || undefined })
    return products.map(apiProductToRecord)
  },

  async update(productId, updates) {
    try {
      const body: Record<string, unknown> = {}
      if (updates.name !== undefined) body.name = updates.name
      if (updates.price !== undefined) body.price = updates.price
      if (updates.quantity !== undefined) body.quantity = updates.quantity
      const product = await api.patch<ApiProduct>(`/products/${encodeURIComponent(productId)}`, body)
      return { ok: true, record: apiProductToRecord(product), queued: false }
    } catch (err) {
      if (err instanceof ApiError) {
        return { ok: false, error: err.isUnavailable ? 'Sin conexión con el servidor. Reintentá cuando vuelva la señal.' : err.message }
      }
      return { ok: false, error: 'No se pudo actualizar el producto.' }
    }
  },

  async remove(productId) {
    try {
      const r = await api.delete<{ id: string; mode: 'deleted' | 'deactivated' }>(`/products/${encodeURIComponent(productId)}`)
      return { ok: true, productId: r.id, mode: r.mode }
    } catch (err) {
      if (err instanceof ApiError) {
        return { ok: false, error: err.isUnavailable ? 'Sin conexión con el servidor. Reintentá cuando vuelva la señal.' : err.message }
      }
      return { ok: false, error: 'No se pudo eliminar el producto.' }
    }
  },
}

let activeGateway: StockGateway = apiStockGateway

/** Permite inyectar otro gateway (tests, modo demo) sin tocar las vistas. */
export function setStockGateway(gateway: StockGateway): void {
  activeGateway = gateway
}

export function saveStockEntry(payload: StockEntryPayload): Promise<SaveStockResult> {
  return activeGateway.save(payload)
}

export function listStockItems(query?: string): Promise<StockRecord[]> {
  return activeGateway.list(query)
}

/** Edición directa de precio/cantidad desde "Ver stock". */
export function updateStockItem(productId: string, updates: StockItemUpdates): Promise<UpdateStockResult> {
  return activeGateway.update(productId, updates)
}

/** Baja de producto desde "Ver stock": lógica si tiene ventas, física si no. */
export function deleteStockItem(productId: string): Promise<DeleteStockResult> {
  return activeGateway.remove(productId)
}

export function getQueuedStockEntries(): ReadonlyArray<QueuedEntry> {
  return readQueue()
}

/**
 * Reintenta enviar los ingresos de stock encolados offline, en orden.
 * Devuelve cuántos se sincronizaron; se detiene en el primer fallo de red.
 */
export async function syncQueuedStockEntries(): Promise<number> {
  const queue = readQueue()
  if (queue.length === 0) return 0
  let synced = 0
  const remaining = [...queue]
  for (const entry of queue) {
    try {
      await postStockEntry(entry)
      remaining.shift()
      synced += 1
    } catch (err) {
      if (err instanceof ApiError && !err.isUnavailable) {
        // Rechazado por validación: descartarlo para no bloquear la cola.
        remaining.shift()
        continue
      }
      break
    }
  }
  writeQueue(remaining)
  return synced
}
