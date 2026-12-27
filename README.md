# La Galera

PWA de punto de venta — React + Vite + TypeScript + `vite-plugin-pwa`.

## Scripts

```bash
npm install
npm run dev       # desarrollo
npm run build     # type-check + build de producción (genera dist/ con SW y manifest)
npm run preview   # sirve dist/ para probar la PWA instalable
```

## Deploy a Azure App Service (Linux, Node 24 LTS)

Producción: <https://la-galera-aqcsgdfsegbfdkcu.westus3-01.azurewebsites.net>

```bash
./deploy-azure.sh              # npm ci + build + deploy.zip + Kudu Zip Deploy + verificación
./deploy-azure.sh --skip-build # reutiliza dist/
./deploy-azure.sh --dry-run    # genera deploy.zip sin subirlo
```

Credenciales (nunca en el repo): `AZURE_DEPLOY_USER`/`AZURE_DEPLOY_PASS` por entorno, un
`.env.deploy` local, o el perfil de publicación descargado del portal guardado en la raíz como
`la-galera.PublishSettings.xml`. Todos están en `.gitignore`.

El ZIP contiene `dist/` más `deploy/server.cjs` y `deploy/package.json`: un servidor HTTP sin
dependencias que App Service arranca con `npm start`. Sirve la SPA con fallback a `index.html`,
`Cache-Control: no-store` en `index.html`/`sw.js`/`manifest.webmanifest` (para que las
actualizaciones de la PWA lleguen al instante) y `immutable` de un año en `assets/`.

## Estructura

```
src/
  App.tsx                         # Flujo: bienvenida -> menú principal -> Venta / Stock / Control
  main.tsx
  components/
    WelcomeScreen.tsx             # Solo primera vez: título + botón "Ingresar"
    MainMenu.tsx                  # Encabezado + tiles Venta / Stock / Control
    SaleModule.tsx                # Orquesta el flujo Venta: escaneo -> resumen
    SaleScannerView.tsx           # Cámara, lectura activa, acumulador y controles
    SaleSummaryView.tsx           # "Venta número …", detalle, total y "Agregar movimiento"
    BarcodeScannerBox.tsx         # getUserMedia + BarcodeDetector (fallback @zxing/browser)
    StockModule.tsx               # Orquesta Stock: menú -> (agregar: 3 pasos | ver: placeholder)
    StockMenuView.tsx             # "Agregar stock" / "Ver stock"
    StockScanStep.tsx             # Paso 1: código de barras + preconsulta del catálogo
    StockDetailsStep.tsx          # Paso 2: nombre, precio, cantidad (validación)
    StockSummaryStep.tsx          # Paso 3: resumen + "Guardar"
    StockInventoryView.tsx        # Ver stock: buscador + acordeones por prioridad
    StockItemDetailView.tsx       # Detalle/edición de precio y cantidad de un producto
    StepIndicator.tsx             # Indicador de pasos 1-2-3
    ControlDashboardView.tsx      # Control: KPIs, buscador y listado paginado de ventas
    SaleDetailModal.tsx           # Desglose de una venta (dialog nativo)
  hooks/
    useOnboarding.ts              # Persistencia en localStorage (clave versionada)
    useOnlineStatus.ts            # Indicador de estado del encabezado
    useSaleDraft.ts               # Estado de la venta en curso (agregar, deshacer, limpiar, agrupar)
  services/
    catalog.ts                    # Catálogo base mock compartido por Venta y Stock
    salesService.ts               # lookupProductByBarcode, submitSaleMovement, listSalesMovements, KPIs, búsqueda
    demoSales.ts                  # Ventas de ejemplo deterministas para Control
    stockService.ts               # findProductByBarcode, saveStockEntry, listStockItems, updateStockItem
  types/
    sale.ts                       # SaleItem, SaleDraft, SaleMovementPayload, …
    stock.ts                      # StockDraft, StockEntryPayload, StockRecord
    barcode-detector.d.ts         # Tipado de la Shape Detection API
  utils/
    format.ts                     # formatCurrency / formatDateTime (es-AR), parseDecimal, createId
    stockPriority.ts              # Umbrales de prioridad de stock (crítico / moderado / menor)
  styles/
    theme.css                     # Tokens, fondo animado, transiciones, componentes base
    sale.css                      # Estilos del módulo Venta
    stock.css                     # Estilos del módulo Stock
    control.css                   # Estilos del módulo Control
```

## Módulo Venta

1. **Escaneo**: la cámara se abre con `getUserMedia` (cámara trasera preferida). Si el navegador
   tiene `BarcodeDetector` nativo se usa; si no, se carga `@zxing/browser` bajo demanda. Lecturas
   repetidas del mismo código dentro de 1,2 s se ignoran. Hay entrada manual como respaldo.
2. **Lectura activa**: cada código consulta `lookupProductByBarcode` y muestra precio/nombre con
   un botón **OK** para sumarlo. **Deshacer** quita la última línea, **Limpiar** vacía (con
   confirmación en el mismo botón) y **Total** pasa al resumen.
3. **Resumen**: `Venta número B-00001` (correlativo local `saleDraftId`), detalle agrupado por
   producto y total. **Agregar movimiento** llama a `submitSaleMovement(payload)`.

### Conectar al backend

`submitSaleMovement` delega en un `SalesGateway`. Por defecto usa `localQueueGateway`, que guarda
el payload en `localStorage` (`la_galera_sale_queue_v1`). Para persistir en la tabla `ventas`:

```ts
import { setSalesGateway } from './services/salesService'

setSalesGateway({
  async submit(payload) {
    const res = await fetch('/api/ventas', { method: 'POST', body: JSON.stringify(payload) })
    if (!res.ok) return { ok: false, error: 'No se pudo registrar la venta.' }
    const { id } = await res.json()
    return { ok: true, saleId: id, queued: false }
  },
})
```

Reemplazá también el catálogo mock de `lookupProductByBarcode` por la consulta real manteniendo
la firma `(code: string) => Promise<Product | null>`.

Códigos de prueba del mock: `7790001000011` ($2.500), `7790001000028` ($6.000),
`7790001000035` ($500).

## Módulo Stock

Menú intermedio con **Agregar stock** y **Ver stock**. El alta tiene 3 pasos:

1. **Código**: escaneo con `BarcodeScannerBox` o entrada manual. Al detectar un código se llama a
   `findProductByBarcode` (busca primero en el stock local, luego en el catálogo base) para
   precargar nombre y precio si el producto ya existe.
2. **Datos**: nombre, precio (acepta `4.750,50`) y cantidad (con stepper −/+). Valida campos
   obligatorios y valores mayores a cero. Si el producto existe, el foco arranca en cantidad.
3. **Confirmar**: resumen exacto e indicación de si es producto nuevo, si se suma stock o si
   además se actualiza el precio. **Guardar** llama a `saveStockEntry(payload)`.

`saveStockEntry` delega en un `StockGateway` (por defecto `localStockGateway`, que mantiene
`la_galera_stock_records_v1` con el stock consolidado y `la_galera_stock_entries_v1` con cada
ingreso). Inyectá el gateway real con `setStockGateway({ save, list, update })`.

### Ver stock

Listado agrupado por prioridad, con buscador en tiempo real (nombre o código, con resaltado y
auto-expansión de los grupos con coincidencias). Los umbrales viven en
`src/utils/stockPriority.ts`:

| Grupo               | Rango por defecto | Tono                    |
| ------------------- | ----------------- | ----------------------- |
| Stock crítico       | 0 a 3 unidades    | rojo sobrio `#9B3A3A`   |
| Stock moderado      | 4 a 10 unidades   | ámbar apagado `#7D6433` |
| Preocupación menor  | más de 10         | celeste grisáceo        |

Al tocar un producto se abre el detalle (misma estructura que el resumen de alta) con edición de
precio y cantidad; **Guardar cambios** llama a `updateStockItem(productId, { price, quantity })`.
Los productos del catálogo base sin movimientos se listan con stock 0 (críticos) y al editarlos
se crea su registro.

## Módulo Control

Tres KPIs calculados en zona horaria local a partir de `createdAt` de cada venta
(`computeSalesKpis`): **Hoy** (desde las 00:00), **Últimos 7 días** y **Último mes**. Las ventanas
son móviles y están definidas en `KPI_WINDOWS` (`last7Days: 7`, `last30Days: 30`); "Último mes"
usa los últimos 30 días, no el mes calendario.

El listado de movimientos (`listSalesMovements`) viene ordenado de la venta más reciente a la más
antigua, muestra 20 por página (`SALES_PAGE_SIZE`) con **Cargar más**, y el buscador
(`filterSalesMovements`) acepta número (`Venta #42`, `#42`, `42`, `B-00042`), nombre de producto,
código de barras, monto total o precio unitario (`9.500`, `$9.500`, `4.750,50`) y fecha legible
(`26 dic`). Al tocar una venta se abre un `<dialog>` con el desglose completo.

Cuando no hay ventas registradas se siembran una vez ventas de ejemplo de los últimos 40 días
(`la_galera_sales_demo_v1`, generadas de forma determinista en `services/demoSales.ts`) y el
correlativo de las ventas reales continúa después de ellas. Para operar solo con datos reales,
poné `DEMO_SALES_ENABLED = false` en `salesService.ts` o dejá esa clave en `[]`. Para conectar al
backend, implementá `SalesGateway.list()` además de `submit()`.

## Permiso de cámara

`BarcodeScannerBox` consulta la Permissions API al montar. Si el permiso ya está otorgado abre
la cámara directamente; si está en `prompt`, muestra una tarjeta "Activar cámara" (el pedido al
navegador parte de un gesto del usuario, requisito en iOS); si fue denegado o no hay cámara,
muestra instrucciones y deja disponible la carga manual. Un indicador sutil informa el estado
(`Cámara activa`, `Permiso pendiente`, `Sin acceso`). La cámara requiere HTTPS o `localhost`.

Los productos y precios cargados desde Stock quedan disponibles de inmediato en el módulo Venta
(`lookupProductByBarcode` consulta el stock local antes que el catálogo base).

## Onboarding y versionado

La bienvenida se muestra una única vez por dispositivo. Al pulsar **Ingresar** se guarda
`la_galera_onboarded_v1 = "true"` en `localStorage` y la app abre siempre directo en la
pantalla principal.

Para volver a mostrar la bienvenida a todos los usuarios en una release, incrementá el sufijo
de `ONBOARDING_KEY` en `src/hooks/useOnboarding.ts` (`_v1` -> `_v2`). Fuera de eso, solo
reaparece si se limpia el almacenamiento del sitio o se reinstala la PWA.
