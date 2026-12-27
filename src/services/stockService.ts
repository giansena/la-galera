import type { SaveStockResult, StockEntryPayload, StockItemUpdates, StockRecord, UpdateStockResult } from '../types/stock'
import { createId } from '../utils/format'
import { findInCatalog, MOCK_CATALOG } from './catalog'

/* ==========================================================================
   Almacén local de stock (mock)
   Reemplazar por llamadas a la API / SQL (tablas `productos` y `stock`)
   manteniendo las mismas firmas públicas.
   ========================================================================== */

const RECORDS_KEY = 'la_galera_stock_records_v1'
const ENTRIES_KEY = 'la_galera_stock_entries_v1'
const LATENCY_MS = 120

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  window.localStorage.setItem(key, JSON.stringify(value))
}

function readRecords(): StockRecord[] {
  return readJson<StockRecord[]>(RECORDS_KEY, [])
}

/** Búsqueda sincrónica usada también por Venta para resolver precios actualizados. */
export function getStockRecord(barcode: string): StockRecord | null {
  return readRecords().find((r) => r.barcode === barcode) ?? null
}

/**
 * Devuelve el producto si ya existe (primero en stock local, luego en catálogo)
 * para precargar nombre/precio en el alta.
 */
export async function findProductByBarcode(code: string): Promise<StockRecord | null> {
  const barcode = code.trim()
  if (!barcode) return null
  await new Promise((resolve) => setTimeout(resolve, LATENCY_MS))

  const record = getStockRecord(barcode)
  if (record) return record

  const product = findInCatalog(barcode)
  if (!product) return null
  return {
    productId: product.id,
    barcode: product.barcode,
    name: product.name,
    price: product.price,
    quantity: 0,
    updatedAt: null,
  }
}

function catalogAsRecord(productId: string): StockRecord | null {
  const product = MOCK_CATALOG.find((p) => p.id === productId)
  if (!product) return null
  return { productId: product.id, barcode: product.barcode, name: product.name, price: product.price, quantity: 0, updatedAt: null }
}

export interface StockGateway {
  save(payload: StockEntryPayload): Promise<SaveStockResult>
  list(): Promise<StockRecord[]>
  update(productId: string, updates: StockItemUpdates): Promise<UpdateStockResult>
}

type QueuedEntry = StockEntryPayload & { entryId: string; queuedAt: string }

export const localStockGateway: StockGateway = {
  async save(payload) {
    await new Promise((resolve) => setTimeout(resolve, 350))
    try {
      const records = readRecords()
      const index = records.findIndex((r) => r.barcode === payload.barcode)
      const now = new Date().toISOString()

      const record: StockRecord =
        index >= 0
          ? {
              ...records[index],
              name: payload.name,
              price: payload.price,
              quantity: records[index].quantity + payload.quantity,
              updatedAt: now,
            }
          : {
              productId: payload.previous?.productId ?? createId('p'),
              barcode: payload.barcode,
              name: payload.name,
              price: payload.price,
              quantity: payload.quantity,
              updatedAt: now,
            }

      if (index >= 0) records[index] = record
      else records.push(record)
      writeJson(RECORDS_KEY, records)

      const entries = readJson<QueuedEntry[]>(ENTRIES_KEY, [])
      entries.push({ ...payload, entryId: createId('se'), queuedAt: now })
      writeJson(ENTRIES_KEY, entries)

      return { ok: true, record, queued: true }
    } catch {
      return { ok: false, error: 'No se pudo guardar el stock en este dispositivo.' }
    }
  },

  async list() {
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS))
    const records = readRecords()
    const known = new Set(records.map((r) => r.barcode))
    // Los productos de catálogo sin movimientos se listan con stock 0 (críticos).
    const fromCatalog = MOCK_CATALOG.filter((p) => !known.has(p.barcode)).map(
      (p): StockRecord => ({ productId: p.id, barcode: p.barcode, name: p.name, price: p.price, quantity: 0, updatedAt: null }),
    )
    return [...records, ...fromCatalog].sort((a, b) => a.name.localeCompare(b.name, 'es'))
  },

  async update(productId, updates) {
    await new Promise((resolve) => setTimeout(resolve, 350))
    try {
      const records = readRecords()
      const index = records.findIndex((r) => r.productId === productId)
      const base = index >= 0 ? records[index] : catalogAsRecord(productId)
      if (!base) return { ok: false, error: 'El producto ya no existe.' }

      const record: StockRecord = {
        ...base,
        name: updates.name?.trim() || base.name,
        price: updates.price ?? base.price,
        quantity: updates.quantity ?? base.quantity,
        updatedAt: new Date().toISOString(),
      }
      if (index >= 0) records[index] = record
      else records.push(record)
      writeJson(RECORDS_KEY, records)
      return { ok: true, record, queued: true }
    } catch {
      return { ok: false, error: 'No se pudo actualizar el stock en este dispositivo.' }
    }
  },
}

let activeGateway: StockGateway = localStockGateway

/** Permite inyectar el gateway real (API/SQL) sin tocar las vistas. */
export function setStockGateway(gateway: StockGateway): void {
  activeGateway = gateway
}

export function saveStockEntry(payload: StockEntryPayload): Promise<SaveStockResult> {
  return activeGateway.save(payload)
}

export function listStockItems(): Promise<StockRecord[]> {
  return activeGateway.list()
}

/** Edición directa de precio/cantidad desde "Ver stock". */
export function updateStockItem(productId: string, updates: StockItemUpdates): Promise<UpdateStockResult> {
  return activeGateway.update(productId, updates)
}
