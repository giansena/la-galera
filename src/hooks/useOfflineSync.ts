import { useEffect } from 'react'
import { syncQueuedSales } from '../services/salesService'
import { syncQueuedStockEntries } from '../services/stockService'

/**
 * Reenvía a la API las ventas e ingresos de stock que quedaron encolados
 * localmente por falta de conexión: al montar la app y cada vez que vuelve `online`.
 */
export function useOfflineSync(): void {
  useEffect(() => {
    let cancelled = false
    const run = async () => {
      try {
        const [stock, sales] = await Promise.all([syncQueuedStockEntries(), syncQueuedSales()])
        if (!cancelled && (stock > 0 || sales > 0)) {
          console.info(`[La Galera] sincronizados offline → stock: ${stock}, ventas: ${sales}`)
        }
      } catch {
        // Se reintenta en el próximo evento online.
      }
    }
    void run()
    window.addEventListener('online', run)
    return () => {
      cancelled = true
      window.removeEventListener('online', run)
    }
  }, [])
}
