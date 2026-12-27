import { useCallback, useState } from 'react'
import { useSaleDraft } from '../hooks/useSaleDraft'
import { SaleScannerView } from './SaleScannerView'
import { SaleSummaryView } from './SaleSummaryView'

type SaleStep = 'scan' | 'summary'

type SaleModuleProps = {
  onExit: () => void
}

export function SaleModule({ onExit }: SaleModuleProps) {
  const [step, setStep] = useState<SaleStep>('scan')
  const sale = useSaleDraft()

  const lastItem = sale.draft.items.at(-1) ?? null

  const startNewSale = useCallback(() => {
    sale.reset()
    setStep('scan')
  }, [sale])

  const exitToMenu = useCallback(() => {
    sale.reset()
    onExit()
  }, [sale, onExit])

  if (step === 'summary') {
    return (
      <SaleSummaryView
        key="summary"
        saleDraftId={sale.draft.saleDraftId}
        items={sale.groupedItems}
        total={sale.total}
        itemCount={sale.itemCount}
        buildPayload={sale.buildPayload}
        onBack={() => setStep('scan')}
        onCompleted={sale.clear}
        onNewSale={startNewSale}
        onBackToMenu={exitToMenu}
      />
    )
  }

  return (
    <SaleScannerView
      key="scan"
      itemCount={sale.itemCount}
      total={sale.total}
      lastItemName={lastItem?.name ?? null}
      onConfirmProduct={sale.addProduct}
      onUndo={sale.undoLast}
      onClear={sale.clear}
      onGoToSummary={() => setStep('summary')}
      onBack={onExit}
    />
  )
}
