import { useCallback, useState } from 'react'
import type { StockDraft, StockRecord } from '../types/stock'
import { StockDetailsStep } from './StockDetailsStep'
import { StockInventoryView } from './StockInventoryView'
import { StockMenuView } from './StockMenuView'
import { StockScanStep } from './StockScanStep'
import { StockSummaryStep } from './StockSummaryStep'

type StockView = 'menu' | 'list' | 'scan' | 'details' | 'summary'

type StockModuleProps = {
  onExit: () => void
}

const EMPTY_DRAFT: StockDraft = { barcode: '', name: '', price: null, quantity: null, existing: null }

type CompleteDraft = StockDraft & { price: number; quantity: number }

function isComplete(d: StockDraft): d is CompleteDraft {
  return d.price != null && d.quantity != null && d.name.length > 0
}

export function StockModule({ onExit }: StockModuleProps) {
  const [view, setView] = useState<StockView>('menu')
  const [draft, setDraft] = useState<StockDraft>(EMPTY_DRAFT)

  const goMenu = useCallback(() => {
    setDraft(EMPTY_DRAFT)
    setView('menu')
  }, [])

  const startAdd = useCallback(() => {
    setDraft(EMPTY_DRAFT)
    setView('scan')
  }, [])

  const handleScanNext = useCallback((barcode: string, existing: StockRecord | null) => {
    setDraft((d) => {
      const sameCode = d.barcode === barcode
      return {
        barcode,
        existing,
        // Si cambió el código, descartamos los datos tipeados para el anterior.
        name: sameCode ? d.name : '',
        price: sameCode ? d.price : null,
        quantity: sameCode ? d.quantity : null,
      }
    })
    setView('details')
  }, [])

  const handleDetailsNext = useCallback((values: { name: string; price: number; quantity: number }) => {
    setDraft((d) => ({ ...d, ...values }))
    setView('summary')
  }, [])

  const renderDetails = () => (
    <StockDetailsStep
      key="details"
      draft={draft}
      onNext={handleDetailsNext}
      onBack={() => setView('scan')}
      onChangeBarcode={() => setView('scan')}
    />
  )

  switch (view) {
    case 'list':
      return <StockInventoryView key="list" onBack={goMenu} onAddStock={startAdd} />

    case 'scan':
      return <StockScanStep key="scan" initialBarcode={draft.barcode} onNext={handleScanNext} onBack={goMenu} />

    case 'summary':
      if (isComplete(draft)) {
        return (
          <StockSummaryStep
            key="summary"
            draft={draft}
            onBack={() => setView('details')}
            onAddAnother={startAdd}
            onBackToStockMenu={goMenu}
          />
        )
      }
      return renderDetails()

    case 'details':
      return renderDetails()

    default:
      return <StockMenuView key="menu" onAddStock={startAdd} onViewStock={() => setView('list')} onBack={onExit} />
  }
}
