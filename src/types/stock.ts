/** Estado consolidado de un producto en stock (fila de la futura tabla `stock`). */
export type StockRecord = {
  productId: string
  barcode: string
  name: string
  price: number
  quantity: number
  /** `null` cuando el producto está en catálogo pero todavía no tuvo movimientos de stock. */
  updatedAt: string | null
}

export type StockItemUpdates = Partial<Pick<StockRecord, 'name' | 'price' | 'quantity'>>

/** Borrador del alta de stock mientras se recorren los 3 pasos. */
export type StockDraft = {
  barcode: string
  name: string
  price: number | null
  quantity: number | null
  /** Producto preexistente (en stock o en catálogo) detectado en el paso 1. */
  existing: StockRecord | null
}

export type StockEntryPayload = {
  barcode: string
  name: string
  price: number
  quantity: number
  /** `null` si es un producto nuevo; si existe, se suma stock y se actualiza el precio. */
  previous: Pick<StockRecord, 'productId' | 'price' | 'quantity'> | null
  currency: 'ARS'
  createdAt: string
  source: 'pwa'
}

export type SaveStockResult =
  | { ok: true; record: StockRecord; queued: boolean }
  | { ok: false; error: string }

export type UpdateStockResult = SaveStockResult

/** `deleted`: borrado físico (sin ventas). `deactivated`: baja lógica (conserva tickets pasados). */
export type DeleteStockResult = { ok: true; productId: string; mode: 'deleted' | 'deactivated' } | { ok: false; error: string }
