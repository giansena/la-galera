import { useCallback, useMemo, useState } from 'react'
import { nextSaleDraftId } from '../services/salesService'
import type { Product, SaleDraft, SaleItem, SaleMovementPayload } from '../types/sale'
import { createId } from '../utils/format'

function newDraft(): SaleDraft {
  return { saleDraftId: nextSaleDraftId(), items: [], createdAt: new Date().toISOString() }
}

export function useSaleDraft() {
  const [draft, setDraft] = useState<SaleDraft>(newDraft)

  const addProduct = useCallback((product: Product) => {
    setDraft((d) => ({
      ...d,
      items: [
        ...d.items,
        {
          lineId: createId('ln'),
          productId: product.id,
          barcode: product.barcode,
          name: product.name,
          unitPrice: product.price,
          quantity: 1,
          addedAt: new Date().toISOString(),
        },
      ],
    }))
  }, [])

  const undoLast = useCallback(() => {
    setDraft((d) => ({ ...d, items: d.items.slice(0, -1) }))
  }, [])

  const clear = useCallback(() => {
    setDraft((d) => ({ ...d, items: [] }))
  }, [])

  const reset = useCallback(() => {
    setDraft(newDraft())
  }, [])

  const total = useMemo(
    () => draft.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
    [draft.items],
  )

  const itemCount = useMemo(
    () => draft.items.reduce((sum, item) => sum + item.quantity, 0),
    [draft.items],
  )

  /** Agrupa líneas por producto para el resumen, preservando el orden de carga. */
  const groupedItems = useMemo(() => {
    const map = new Map<string, SaleItem>()
    for (const item of draft.items) {
      const existing = map.get(item.productId)
      if (existing) {
        map.set(item.productId, { ...existing, quantity: existing.quantity + item.quantity })
      } else {
        map.set(item.productId, { ...item })
      }
    }
    return Array.from(map.values())
  }, [draft.items])

  const buildPayload = useCallback((): SaleMovementPayload => {
    return {
      saleDraftId: draft.saleDraftId,
      lines: groupedItems.map((item) => ({
        productId: item.productId,
        barcode: item.barcode,
        name: item.name,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
        lineTotal: item.unitPrice * item.quantity,
      })),
      itemCount,
      total,
      currency: 'ARS',
      createdAt: new Date().toISOString(),
      source: 'pwa',
    }
  }, [draft.saleDraftId, groupedItems, itemCount, total])

  return { draft, total, itemCount, groupedItems, addProduct, undoLast, clear, reset, buildPayload }
}
