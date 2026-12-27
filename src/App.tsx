import { useCallback, useState } from 'react'
import { ControlDashboardView } from './components/ControlDashboardView'
import { MainMenu, type ModuleId } from './components/MainMenu'
import { SaleModule } from './components/SaleModule'
import { StockModule } from './components/StockModule'
import { WelcomeScreen } from './components/WelcomeScreen'
import { useOfflineSync } from './hooks/useOfflineSync'
import { useOnboarding } from './hooks/useOnboarding'

export default function App() {
  const { onboarded, completeOnboarding } = useOnboarding()
  useOfflineSync()
  const [activeModule, setActiveModule] = useState<ModuleId | null>(null)

  const closeModule = useCallback(() => setActiveModule(null), [])

  let content: React.ReactNode
  if (!onboarded) {
    content = <WelcomeScreen onEnter={completeOnboarding} />
  } else if (activeModule === 'venta') {
    content = <SaleModule key="venta" onExit={closeModule} />
  } else if (activeModule === 'stock') {
    content = <StockModule key="stock" onExit={closeModule} />
  } else if (activeModule === 'control') {
    content = <ControlDashboardView key="control" onBack={closeModule} />
  } else {
    content = <MainMenu key="menu" onSelect={setActiveModule} />
  }

  return (
    <div className="app">
      <div className="app-bg" aria-hidden="true" />
      {content}
    </div>
  )
}
