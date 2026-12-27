import type { Product } from '../types/sale'

/**
 * Catálogo base (mock). Compartido por Venta y Stock hasta que exista la
 * tabla `productos` en el backend.
 */
export const MOCK_CATALOG: ReadonlyArray<Product> = [
  { id: 'p-001', barcode: '7790001000011', name: 'Producto 1', price: 2500 },
  { id: 'p-002', barcode: '7790001000028', name: 'Producto 2', price: 6000 },
  { id: 'p-003', barcode: '7790001000035', name: 'Producto 3', price: 500 },
  { id: 'p-004', barcode: '7790001000042', name: 'Producto 4', price: 1250 },
  { id: 'p-005', barcode: '7790001000059', name: 'Producto 5', price: 3800 },
  { id: 'p-006', barcode: '0000000000000', name: 'Producto demo', price: 1000 },
]

export function findInCatalog(barcode: string): Product | null {
  return MOCK_CATALOG.find((p) => p.barcode === barcode) ?? null
}
