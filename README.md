# La Galera

PWA de punto de venta — React + Vite + TypeScript + `vite-plugin-pwa`, con API Node/Express
(`deploy/`) sobre **Azure SQL Database** (`la-galera.database.windows.net` / base `la-galera`).

## Scripts

```bash
npm install
cp .env.example .env   # completar SQL_USER / SQL_PASSWORD (archivo ignorado por git)
npm run api            # API Express + estáticos en http://localhost:8080 (lee .env)
npm run dev            # Vite en 5173, proxea /api -> 8080
npm run build          # type-check + build de producción (genera dist/ con SW y manifest)
npm run preview        # sirve dist/ para probar la PWA instalable
npm run db:schema      # aplica sql/schema.sql (idempotente) a la base configurada en .env
npm run db:reset       # BORRA todos los datos operativos (solo para limpiar datos de prueba)
npm run db:smoke       # smoke test end-to-end contra producción (o `node scripts/smoke-test.cjs http://localhost:8080`)
```

## Base de datos (Azure SQL)

`sql/schema.sql` es T-SQL idempotente (`IF OBJECT_ID … IS NULL` / `CREATE OR ALTER`):

| Objeto | Rol |
| --- | --- |
| `dbo.products` | Catálogo + stock consolidado (`barcode` único, `unit_price`, `stock_qty`, umbrales `low_stock_limit`=3 / `mod_stock_limit`=10) |
| `dbo.stock_movements` | Historial `IN` / `OUT` / `ADJUST` con `qty_before`/`qty_after` y `reference_id` (= `sale_id` en ventas) |
| `dbo.sales`, `dbo.sale_items` | Cabecera e ítems con snapshot de nombre/código/precio. `status` = `COMPLETED` / `VOIDED` (anulada), con `updated_at` / `voided_at` |
| `dbo.SaleItemInput` | Tipo de tabla `(product_id, quantity)` para `sp_RecordSale` |
| `dbo.sp_AddStockEntry` | Alta de stock: upsert por código de barras + movimiento `IN` |
| `dbo.sp_RecordSale` | Venta transaccional: valida stock, inserta cabecera/ítems, descuenta y registra `OUT`. Acepta `@created_at` para sincronizar ventas encoladas offline |
| `dbo.sp_AdjustProduct` | Edición de precio/cantidad desde "Ver stock" + movimiento `ADJUST` |
| `dbo.sp_UpdateSale` | Edición de una venta (Control): recibe la composición final, aplica el delta en `stock_qty`, registra `ADJUST` con `reference_id = sale_id` y recalcula `total_amount` / `item_count` |
| `dbo.sp_DeleteSale` | Anulación de una venta (Control): repone el stock de cada ítem con `ADJUST`, marca `status = 'VOIDED'`; deja de contar en KPIs y listado |
| `dbo.sp_DeleteProduct` | Baja de producto (Ver stock): lógica (`is_active = 0`, stock a 0 con `ADJUST`) si tiene ventas; física si no |
| `dbo.vw_StockPriority` | `URGENTE` / `MODERADO` / `MENOR` según umbrales |
| `dbo.vw_ControlKPIs` | Hoy / últimos 7 días / últimos 30 días en hora Argentina (`SWITCHOFFSET(created_at, '-03:00')`) |

La base es serverless con auto-pausa: la primera consulta tras una pausa puede tardar hasta ~60 s;
`deploy/db.cjs` reintenta automáticamente.

## API (`deploy/api.cjs`)

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/health` | Conexión a la base (`{ ok, db, now, latencyMs }`) |
| `GET` | `/api/products/:barcode` | Producto activo por código (404 si no existe) |
| `PATCH` | `/api/products/:id` | `{ name?, price?, quantity? }` → `sp_AdjustProduct` |
| `DELETE` | `/api/products/:id` | → `sp_DeleteProduct`, devuelve `{ id, mode: 'deleted' \| 'deactivated' }` |
| `POST` | `/api/stock` | `{ barcode, name, price, quantity }` → `sp_AddStockEntry` |
| `GET` | `/api/stock/priority?q=` | `vw_StockPriority` ordenada por prioridad y nombre |
| `POST` | `/api/sales` | `{ lines: [{ productId, quantity }], createdAt? }` → `sp_RecordSale`, devuelve `saleId` |
| `GET` | `/api/sales?page=1&pageSize=20&q=` | Ventas con ítems, paginadas, búsqueda por número / producto / código / monto |
| `GET` | `/api/sales/:id` | Una venta con sus ítems (cualquier estado) |
| `PATCH` | `/api/sales/:id` | `{ lines: [{ productId, quantity }] }` composición final → `sp_UpdateSale` (409 si falta stock) |
| `DELETE` | `/api/sales/:id` | → `sp_DeleteSale`, devuelve `{ saleId, status: 'VOIDED', restoredQty }` |
| `GET` | `/api/control/kpis` | `vw_ControlKPIs` |

Errores de negocio de los SP (`THROW 5000x`) se devuelven como `400`/`404`/`409` con `{ error, code }`
(p. ej. `409 SQL_50002` = stock insuficiente).

### Variables de entorno

| Variable | Valor |
| --- | --- |
| `SQL_SERVER` | `la-galera.database.windows.net` |
| `SQL_DATABASE` | `la-galera` |
| `SQL_USER` | usuario SQL |
| `SQL_PASSWORD` | contraseña |

En local van en `.env` (ignorado por git). En Azure son **App Settings** del App Service
(portal → Configuración → Variables de entorno, o `az webapp config appsettings set`). Nunca se
incluyen en el ZIP ni llegan al frontend.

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

El ZIP contiene `dist/`, `deploy/server.cjs` + `api.cjs` + `db.cjs`, `package.json`/`package-lock.json`
y `node_modules/` de producción (`express`, `mssql`, `dotenv`, instalados en el stage con `npm ci --omit=dev`).
App Service arranca `npm start` → `server.cjs`, que monta la API en `/api` y sirve la SPA con
fallback a `index.html`, `Cache-Control: no-store` en `index.html`/`sw.js`/`manifest.webmanifest`
y `immutable` de un año en `assets/`. El Service Worker excluye `/api/*` del fallback y no lo cachea.
Al terminar, el script verifica `/api/health`.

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
    useHistoryNavigation.ts       # Botón "Atrás" del dispositivo ↔ pila de pantallas (history.pushState / popstate)
    useOfflineSync.ts             # Reenvía las colas offline (ventas/stock) al montar y al volver online
    useOnlineStatus.ts            # Indicador de estado del encabezado
    useSaleDraft.ts               # Estado de la venta en curso (agregar, deshacer, limpiar, agrupar)
  services/
    api.ts                        # fetch tipado a /api, ApiError, helpers de localStorage
    salesService.ts               # lookupProductByBarcode, submitSaleMovement, fetchSalesPage, fetchSalesKpis, cola offline
    stockService.ts               # findProductByBarcode, saveStockEntry, listStockItems, updateStockItem, cola offline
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
3. **Resumen**: `Borrador B-00001` (correlativo local mientras se arma), detalle agrupado por
   producto y total. **Agregar movimiento** hace `POST /api/sales` (`sp_RecordSale`) y la pantalla
   de confirmación muestra **Venta número `#<sale_id>`** con el ID real de `dbo.sales`.

### Respaldo offline

Si el servidor no responde (sin red, 502/503/504, timeout), la venta se guarda en
`localStorage` (`la_galera_sale_queue_v2`) y se muestra como pendiente. `useOfflineSync` la
reenvía (con su `createdAt` original) al montar la app y cada vez que vuelve el evento `online`.
Los rechazos de negocio (p. ej. stock insuficiente) no se encolan: se muestran como error.

## Módulo Stock

Menú intermedio con **Agregar stock** y **Ver stock**. El alta tiene 3 pasos:

1. **Código**: escaneo con `BarcodeScannerBox` o entrada manual. Al detectar un código se llama a
   `findProductByBarcode` (`GET /api/products/:barcode`) para precargar nombre y precio si el
   producto ya existe. Si no hay conexión se ofrece **Reintentar**.
2. **Datos**: nombre, precio (acepta `4.750,50`) y cantidad (con stepper −/+). Valida campos
   obligatorios y valores mayores a cero. Si el producto existe, el foco arranca en cantidad.
3. **Confirmar**: resumen exacto e indicación de si es producto nuevo, si se suma stock o si
   además se actualiza el precio. **Guardar** llama a `saveStockEntry(payload)`.

`saveStockEntry` hace `POST /api/stock` (`sp_AddStockEntry`: crea el producto o suma cantidad y
actualiza nombre/precio). Sin conexión, el ingreso se encola en `la_galera_stock_queue_v2` y se
sincroniza al volver online.

### Ver stock

Listado agrupado por prioridad, con buscador en tiempo real (nombre o código, con resaltado y
auto-expansión de los grupos con coincidencias). Los umbrales viven en
`src/utils/stockPriority.ts`:

| Grupo               | Rango por defecto | Tono                    |
| ------------------- | ----------------- | ----------------------- |
| Stock crítico       | 0 a 3 unidades    | rojo sobrio `#9B3A3A`   |
| Stock moderado      | 4 a 10 unidades   | ámbar apagado `#7D6433` |
| Preocupación menor  | más de 10         | celeste grisáceo        |

El listado viene de `GET /api/stock/priority` (`vw_StockPriority`). Al tocar un producto se abre
el detalle con edición de precio y cantidad; **Guardar cambios** hace `PATCH /api/products/:id`
(`sp_AdjustProduct`), que registra un movimiento `ADJUST` si cambia la cantidad.

**Eliminar producto** (con confirmación) hace `DELETE /api/products/:id` (`sp_DeleteProduct`). Si el
producto tiene ventas registradas se da de baja lógica (`is_active = 0`, stock a 0 con `ADJUST`) para
no romper los tickets pasados; desaparece de `vw_StockPriority` y el escáner deja de reconocerlo. Si
nunca se vendió, se borra físicamente. Volver a cargarlo desde "Agregar stock" con el mismo código lo
reactiva.

## Módulo Control

Tres KPIs calculados en SQL (`vw_ControlKPIs`, vía `GET /api/control/kpis`) en hora Argentina
(-03:00): **Hoy** (desde las 00:00), **Últimos 7 días** y **Último mes**. Las ventanas son móviles;
"Último mes" usa los últimos 30 días, no el mes calendario.

El listado de movimientos (`GET /api/sales`) viene ordenado de la venta más reciente a la más
antigua, en páginas de 20 (`SALES_PAGE_SIZE`) con **Cargar más**, y el buscador (con *debounce*
de 300 ms, resuelto en el servidor) acepta número (`Venta #42`, `#42`, `42`), nombre de producto
(sin distinguir acentos), código de barras, monto total o precio unitario (`9.500`, `$9.500`,
`4.750,50`). Las ventas encoladas offline se muestran primero como "Pendiente de sincronizar".
Al tocar una venta se abre un `<dialog>` con el desglose completo y las acciones **Editar** y **Borrar**
(solo para ventas sincronizadas):

- **Editar**: steppers por línea y **Quitar** / **Restaurar**; el total y los ítems se recalculan en vivo.
  **Guardar cambios** hace `PATCH /api/sales/:id` (`sp_UpdateSale`), que aplica el delta en el stock
  (409 si no alcanza), registra `ADJUST` por producto y devuelve la venta recalculada. La fila del
  listado se actualiza en sitio y los KPIs se vuelven a pedir.
- **Borrar**: confirmación explícita (muestra cuántas unidades se reponen). `DELETE /api/sales/:id`
  (`sp_DeleteSale`) repone el stock, marca la venta `VOIDED` y la saca del listado y de los KPIs.

## Navegación con el botón "Atrás" del dispositivo

`src/hooks/useHistoryNavigation.ts` sincroniza la pila de pantallas con `history`. Cada pantalla con
botón **Volver** registra su acción con `useBackHandler(enabled, handler)`; el hook mantiene una
entrada de `history` por nivel y, ante `popstate`, ejecuta el handler del tope (equivale a tocar
**Volver**). En el menú principal hay una entrada centinela: un "Atrás" muestra el aviso discreto
"Tocá Atrás de nuevo para salir" durante ~2 s; un segundo "Atrás" sale de la PWA y, si no, la entrada
se restaura. La sincronización es convergente (reload en profundidad, botón "Adelante", pantallas que
no pueden retroceder mientras guardan). Al retroceder desde el escáner, `BarcodeScannerBox` libera la
cámara en su desmontaje y también ante `pagehide`.

## Permiso de cámara

`BarcodeScannerBox` consulta la Permissions API al montar. Si el permiso ya está otorgado abre
la cámara directamente; si está en `prompt`, muestra una tarjeta "Activar cámara" (el pedido al
navegador parte de un gesto del usuario, requisito en iOS); si fue denegado o no hay cámara,
muestra instrucciones y deja disponible la carga manual. Un indicador sutil informa el estado
(`Cámara activa`, `Permiso pendiente`, `Sin acceso`). La cámara requiere HTTPS o `localhost`.

Los productos y precios cargados desde Stock quedan disponibles de inmediato en el módulo Venta
(ambos consultan `dbo.products` a través de `GET /api/products/:barcode`).

## Onboarding y versionado

La bienvenida se muestra una única vez por dispositivo. Al pulsar **Ingresar** se guarda
`la_galera_onboarded_v1 = "true"` en `localStorage` y la app abre siempre directo en la
pantalla principal.

Para volver a mostrar la bienvenida a todos los usuarios en una release, incrementá el sufijo
de `ONBOARDING_KEY` en `src/hooks/useOnboarding.ts` (`_v1` -> `_v2`). Fuera de eso, solo
reaparece si se limpia el almacenamiento del sitio o se reinstala la PWA.
