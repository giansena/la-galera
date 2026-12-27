export type Product = {
  id: string
  barcode: string
  name: string
  price: number
}

/** Una línea de la venta en curso. Cada escaneo confirmado genera una línea. */
export type SaleItem = {
  /** Identificador único de la línea (no del producto) para deshacer con precisión. */
  lineId: string
  productId: string
  barcode: string
  name: string
  unitPrice: number
  quantity: number
  addedAt: string
}

export type SaleDraft = {
  /**
   * Correlativo local del borrador (`B-00001`). El número definitivo es el
   * `sale_id` de `dbo.sales` que devuelve `POST /api/sales`.
   */
  saleDraftId: string
  items: SaleItem[]
  createdAt: string
}

export type SaleMovementLine = {
  productId: string
  barcode: string
  name: string
  unitPrice: number
  quantity: number
  lineTotal: number
}

export type SaleMovementPayload = {
  saleDraftId: string
  lines: SaleMovementLine[]
  itemCount: number
  total: number
  currency: 'ARS'
  createdAt: string
  /** Cliente que originó la venta (PWA, terminal, etc.). */
  source: 'pwa'
}

export type SubmitSaleResult =
  | { ok: true; saleId: string; queued: boolean }
  | { ok: false; error: string }

/** Venta confirmada (fila de la tabla `ventas`), tal como la consume Control. */
export type SaleMovement = {
  saleId: string
  /** Número correlativo legible (`Venta #42`). */
  saleNumber: number
  saleDraftId: string
  lines: SaleMovementLine[]
  itemCount: number
  total: number
  createdAt: string
  /** `queued`: guardada localmente a la espera de sincronizar. `synced`: registrada en Azure SQL. */
  status: 'queued' | 'synced'
}

export type SalesKpiValue = {
  total: number
  count: number
}

export type SalesKpis = {
  today: SalesKpiValue
  last7Days: SalesKpiValue
  last30Days: SalesKpiValue
}

/** Composición final de una venta al editarla: cantidades nuevas por producto (los ausentes se quitan). */
export type SaleLineUpdate = {
  productId: string
  quantity: number
}

export type UpdateSaleResult = { ok: true; sale: SaleMovement } | { ok: false; error: string }

export type DeleteSaleResult = { ok: true; saleId: string; restoredQty: number } | { ok: false; error: string }
