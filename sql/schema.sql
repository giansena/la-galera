-- =============================================================================
-- La Galera — Esquema Azure SQL Database (T-SQL idempotente)
-- Base: la-galera  |  Servidor: la-galera.database.windows.net
-- Zona horaria de negocio: Argentina (-03:00). Los timestamps se guardan como
-- DATETIMEOFFSET y se convierten con SWITCHOFFSET en las vistas.
--
-- Ejecutar con:  npm run db:schema   (usa .env: SQL_SERVER, SQL_DATABASE, SQL_USER, SQL_PASSWORD)
-- Cada bloque está separado por GO; el runner (scripts/run-sql.cjs) los ejecuta en orden.
-- =============================================================================

-------------------------------------------------------------------------------
-- 1. Tablas
-------------------------------------------------------------------------------
IF OBJECT_ID(N'dbo.products', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.products (
    product_id      INT            NOT NULL IDENTITY(1,1),
    barcode         NVARCHAR(64)   NOT NULL,
    name            NVARCHAR(160)  NOT NULL,
    category        NVARCHAR(80)   NULL,
    unit_price      DECIMAL(12,2)  NOT NULL,
    stock_qty       INT            NOT NULL CONSTRAINT DF_products_stock      DEFAULT (0),
    low_stock_limit INT            NOT NULL CONSTRAINT DF_products_low_limit  DEFAULT (3),
    mod_stock_limit INT            NOT NULL CONSTRAINT DF_products_mod_limit  DEFAULT (10),
    is_active       BIT            NOT NULL CONSTRAINT DF_products_active     DEFAULT (1),
    created_at      DATETIMEOFFSET NOT NULL CONSTRAINT DF_products_created    DEFAULT SYSDATETIMEOFFSET(),
    updated_at      DATETIMEOFFSET NOT NULL CONSTRAINT DF_products_updated    DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_products         PRIMARY KEY CLUSTERED (product_id),
    CONSTRAINT UX_products_barcode UNIQUE (barcode),
    CONSTRAINT CK_products_price   CHECK (unit_price >= 0)
  );
  CREATE INDEX IX_products_name      ON dbo.products (name);
  CREATE INDEX IX_products_stock_qty ON dbo.products (stock_qty, is_active);
END
GO

IF OBJECT_ID(N'dbo.stock_movements', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.stock_movements (
    movement_id     BIGINT         NOT NULL IDENTITY(1,1),
    product_id      INT            NOT NULL,
    movement_type   VARCHAR(16)    NOT NULL,  -- IN | OUT | ADJUST
    qty_delta       INT            NOT NULL,
    qty_before      INT            NOT NULL,
    qty_after       INT            NOT NULL,
    unit_price_snap DECIMAL(12,2)  NOT NULL,
    reference_id    BIGINT         NULL,      -- sale_id cuando movement_type = OUT
    notes           NVARCHAR(240)  NULL,
    created_at      DATETIMEOFFSET NOT NULL CONSTRAINT DF_stock_movements_created DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_stock_movements         PRIMARY KEY CLUSTERED (movement_id),
    CONSTRAINT FK_stock_movements_product FOREIGN KEY (product_id) REFERENCES dbo.products (product_id),
    CONSTRAINT CK_stock_movements_type    CHECK (movement_type IN ('IN', 'OUT', 'ADJUST'))
  );
  CREATE INDEX IX_stock_movements_product_date ON dbo.stock_movements (product_id, created_at);
  CREATE INDEX IX_stock_movements_ref          ON dbo.stock_movements (movement_type, reference_id);
END
GO

IF OBJECT_ID(N'dbo.sales', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.sales (
    sale_id        BIGINT         NOT NULL IDENTITY(1,1),
    total_amount   DECIMAL(12,2)  NOT NULL,
    item_count     INT            NOT NULL,
    payment_method VARCHAR(20)    NOT NULL CONSTRAINT DF_sales_payment DEFAULT ('EFECTIVO'),
    status         VARCHAR(16)    NOT NULL CONSTRAINT DF_sales_status  DEFAULT ('COMPLETED'),
    created_at     DATETIMEOFFSET NOT NULL CONSTRAINT DF_sales_created DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_sales        PRIMARY KEY CLUSTERED (sale_id),
    CONSTRAINT CK_sales_total  CHECK (total_amount >= 0),
    CONSTRAINT CK_sales_items  CHECK (item_count > 0)
  );
  CREATE INDEX IX_sales_created_desc ON dbo.sales (created_at DESC, sale_id DESC);
END
GO

IF OBJECT_ID(N'dbo.sale_items', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.sale_items (
    sale_item_id    BIGINT        NOT NULL IDENTITY(1,1),
    sale_id         BIGINT        NOT NULL,
    product_id      INT           NOT NULL,
    barcode_snap    NVARCHAR(64)  NOT NULL,
    name_snap       NVARCHAR(160) NOT NULL,
    unit_price_snap DECIMAL(12,2) NOT NULL,
    quantity        INT           NOT NULL,
    line_total      AS CAST(unit_price_snap * quantity AS DECIMAL(12,2)) PERSISTED,
    CONSTRAINT PK_sale_items         PRIMARY KEY CLUSTERED (sale_item_id),
    CONSTRAINT FK_sale_items_sale    FOREIGN KEY (sale_id)    REFERENCES dbo.sales (sale_id) ON DELETE CASCADE,
    CONSTRAINT FK_sale_items_product FOREIGN KEY (product_id) REFERENCES dbo.products (product_id),
    CONSTRAINT CK_sale_items_qty     CHECK (quantity > 0)
  );
  CREATE INDEX IX_sale_items_sale   ON dbo.sale_items (sale_id);
  CREATE INDEX IX_sale_items_search ON dbo.sale_items (name_snap, barcode_snap);
END
GO

-- Auditoría de edición/anulación de ventas (Control → Editar / Borrar).
IF COL_LENGTH(N'dbo.sales', N'updated_at') IS NULL
  ALTER TABLE dbo.sales ADD updated_at DATETIMEOFFSET NULL;
GO

IF COL_LENGTH(N'dbo.sales', N'voided_at') IS NULL
  ALTER TABLE dbo.sales ADD voided_at DATETIMEOFFSET NULL;
GO

-------------------------------------------------------------------------------
-- 2. Tipo de tabla para los ítems de una venta
-------------------------------------------------------------------------------
IF TYPE_ID(N'dbo.SaleItemInput') IS NULL
BEGIN
  CREATE TYPE dbo.SaleItemInput AS TABLE (
    product_id INT NOT NULL,
    quantity   INT NOT NULL CHECK (quantity > 0)
  );
END
GO

-------------------------------------------------------------------------------
-- 3. Stored procedures
-------------------------------------------------------------------------------
-- Alta de stock (módulo "Agregar stock"). Upsert por código de barras:
-- crea el producto o suma cantidad y actualiza nombre/precio. Registra IN.
CREATE OR ALTER PROCEDURE dbo.sp_AddStockEntry
  @barcode    NVARCHAR(64),
  @name       NVARCHAR(160),
  @unit_price DECIMAL(12,2),
  @quantity   INT,
  @category   NVARCHAR(80)  = NULL,
  @notes      NVARCHAR(240) = N'Ingreso desde PWA Agregar stock'
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  IF @quantity <= 0
    THROW 50001, 'La cantidad a ingresar debe ser mayor a 0.', 1;
  IF @unit_price < 0
    THROW 50004, 'El precio no puede ser negativo.', 1;

  BEGIN TRAN;

  DECLARE @product_id INT, @qty_before INT, @qty_after INT, @movement_id BIGINT;

  SELECT @product_id = product_id, @qty_before = stock_qty
  FROM dbo.products WITH (UPDLOCK, HOLDLOCK)
  WHERE barcode = @barcode;

  IF @product_id IS NULL
  BEGIN
    INSERT INTO dbo.products (barcode, name, category, unit_price, stock_qty)
    VALUES (@barcode, @name, @category, @unit_price, @quantity);
    SET @product_id = SCOPE_IDENTITY();
    SET @qty_before = 0;
    SET @qty_after  = @quantity;
  END
  ELSE
  BEGIN
    SET @qty_after = @qty_before + @quantity;
    UPDATE dbo.products
    SET name       = @name,
        category   = COALESCE(@category, category),
        unit_price = @unit_price,
        stock_qty  = @qty_after,
        is_active  = 1,
        updated_at = SYSDATETIMEOFFSET()
    WHERE product_id = @product_id;
  END

  INSERT INTO dbo.stock_movements (product_id, movement_type, qty_delta, qty_before, qty_after, unit_price_snap, notes)
  VALUES (@product_id, 'IN', @quantity, @qty_before, @qty_after, @unit_price, @notes);
  SET @movement_id = SCOPE_IDENTITY();

  COMMIT TRAN;

  SELECT p.product_id, p.barcode, p.name, p.category, p.unit_price, p.stock_qty, p.updated_at, @movement_id AS movement_id
  FROM dbo.products p
  WHERE p.product_id = @product_id;
END
GO

-- Registro de venta (módulo "Venta"). Valida stock, inserta cabecera + ítems,
-- descuenta stock y registra movimientos OUT referenciando la venta.
-- @created_at permite sincronizar ventas encoladas offline con su hora original.
CREATE OR ALTER PROCEDURE dbo.sp_RecordSale
  @payment_method VARCHAR(20) = 'EFECTIVO',
  @items          dbo.SaleItemInput READONLY,
  @created_at     DATETIMEOFFSET = NULL
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  IF NOT EXISTS (SELECT 1 FROM @items)
    THROW 50003, 'La venta debe contener al menos un producto.', 1;

  BEGIN TRAN;

  DECLARE @grouped TABLE (product_id INT PRIMARY KEY, quantity INT NOT NULL);
  INSERT INTO @grouped (product_id, quantity)
  SELECT product_id, SUM(quantity) FROM @items GROUP BY product_id;

  IF EXISTS (
    SELECT 1 FROM @grouped g
    LEFT JOIN dbo.products p ON p.product_id = g.product_id AND p.is_active = 1
    WHERE p.product_id IS NULL
  )
  BEGIN
    ROLLBACK TRAN;
    THROW 50005, 'Uno de los productos de la venta no existe o fue dado de baja.', 1;
  END

  IF EXISTS (
    SELECT 1 FROM @grouped g
    JOIN dbo.products p WITH (UPDLOCK, HOLDLOCK) ON p.product_id = g.product_id
    WHERE p.stock_qty < g.quantity
  )
  BEGIN
    ROLLBACK TRAN;
    THROW 50002, 'Stock insuficiente para completar la venta.', 1;
  END

  DECLARE @total_amount DECIMAL(12,2), @item_count INT, @sale_id BIGINT;

  SELECT @total_amount = SUM(CAST(p.unit_price * g.quantity AS DECIMAL(12,2))),
         @item_count   = SUM(g.quantity)
  FROM @grouped g JOIN dbo.products p ON p.product_id = g.product_id;

  INSERT INTO dbo.sales (total_amount, item_count, payment_method, status, created_at)
  VALUES (@total_amount, @item_count, @payment_method, 'COMPLETED', COALESCE(@created_at, SYSDATETIMEOFFSET()));
  SET @sale_id = SCOPE_IDENTITY();

  INSERT INTO dbo.sale_items (sale_id, product_id, barcode_snap, name_snap, unit_price_snap, quantity)
  SELECT @sale_id, p.product_id, p.barcode, p.name, p.unit_price, g.quantity
  FROM @grouped g JOIN dbo.products p ON p.product_id = g.product_id;

  INSERT INTO dbo.stock_movements (product_id, movement_type, qty_delta, qty_before, qty_after, unit_price_snap, reference_id, notes)
  SELECT p.product_id, 'OUT', -g.quantity, p.stock_qty, p.stock_qty - g.quantity, p.unit_price, @sale_id, CONCAT(N'Venta #', @sale_id)
  FROM @grouped g JOIN dbo.products p ON p.product_id = g.product_id;

  UPDATE p
  SET p.stock_qty  = p.stock_qty - g.quantity,
      p.updated_at = SYSDATETIMEOFFSET()
  FROM dbo.products p JOIN @grouped g ON g.product_id = p.product_id;

  COMMIT TRAN;

  SELECT sale_id, total_amount, item_count, payment_method, status, created_at
  FROM dbo.sales WHERE sale_id = @sale_id;
END
GO

-- Ajuste manual desde "Ver stock" (precio y/o cantidad). Registra ADJUST si cambia la cantidad.
CREATE OR ALTER PROCEDURE dbo.sp_AdjustProduct
  @product_id INT,
  @name       NVARCHAR(160) = NULL,
  @unit_price DECIMAL(12,2) = NULL,
  @stock_qty  INT           = NULL,
  @notes      NVARCHAR(240) = N'Ajuste manual desde PWA Ver stock'
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  IF @stock_qty IS NOT NULL AND @stock_qty < 0
    THROW 50006, 'La cantidad en stock no puede ser negativa.', 1;
  IF @unit_price IS NOT NULL AND @unit_price < 0
    THROW 50004, 'El precio no puede ser negativo.', 1;

  BEGIN TRAN;

  DECLARE @qty_before INT, @price_now DECIMAL(12,2);
  SELECT @qty_before = stock_qty, @price_now = unit_price
  FROM dbo.products WITH (UPDLOCK, HOLDLOCK)
  WHERE product_id = @product_id;

  IF @qty_before IS NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50005, 'El producto no existe.', 1;
  END

  UPDATE dbo.products
  SET name       = COALESCE(NULLIF(LTRIM(RTRIM(@name)), N''), name),
      unit_price = COALESCE(@unit_price, unit_price),
      stock_qty  = COALESCE(@stock_qty, stock_qty),
      updated_at = SYSDATETIMEOFFSET()
  WHERE product_id = @product_id;

  IF @stock_qty IS NOT NULL AND @stock_qty <> @qty_before
    INSERT INTO dbo.stock_movements (product_id, movement_type, qty_delta, qty_before, qty_after, unit_price_snap, notes)
    VALUES (@product_id, 'ADJUST', @stock_qty - @qty_before, @qty_before, @stock_qty, COALESCE(@unit_price, @price_now), @notes);

  COMMIT TRAN;

  SELECT product_id, barcode, name, category, unit_price, stock_qty, updated_at
  FROM dbo.products WHERE product_id = @product_id;
END
GO

-- Anulación de una venta (Control → Borrar). Baja lógica: status = 'VOIDED'.
-- Repone el stock de cada ítem y registra movimientos ADJUST compensatorios
-- referenciando la venta. La venta deja de contar en vw_ControlKPIs y en el listado.
CREATE OR ALTER PROCEDURE dbo.sp_DeleteSale
  @sale_id BIGINT,
  @notes   NVARCHAR(240) = NULL
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  BEGIN TRAN;

  DECLARE @status VARCHAR(16);
  SELECT @status = status FROM dbo.sales WITH (UPDLOCK, HOLDLOCK) WHERE sale_id = @sale_id;

  IF @status IS NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50007, 'La venta no existe.', 1;
  END
  IF @status <> 'COMPLETED'
  BEGIN
    ROLLBACK TRAN;
    THROW 50008, 'La venta ya fue anulada.', 1;
  END

  DECLARE @lines TABLE (product_id INT PRIMARY KEY, quantity INT NOT NULL, unit_price_snap DECIMAL(12,2) NOT NULL);
  INSERT INTO @lines (product_id, quantity, unit_price_snap)
  SELECT product_id, SUM(quantity), MAX(unit_price_snap)
  FROM dbo.sale_items WHERE sale_id = @sale_id
  GROUP BY product_id;

  INSERT INTO dbo.stock_movements (product_id, movement_type, qty_delta, qty_before, qty_after, unit_price_snap, reference_id, notes)
  SELECT p.product_id, 'ADJUST', l.quantity, p.stock_qty, p.stock_qty + l.quantity, l.unit_price_snap, @sale_id,
         COALESCE(@notes, CONCAT(N'Anulación de venta #', @sale_id))
  FROM @lines l JOIN dbo.products p WITH (UPDLOCK, HOLDLOCK) ON p.product_id = l.product_id;

  UPDATE p
  SET p.stock_qty  = p.stock_qty + l.quantity,
      p.updated_at = SYSDATETIMEOFFSET()
  FROM dbo.products p JOIN @lines l ON l.product_id = p.product_id;

  UPDATE dbo.sales
  SET status     = 'VOIDED',
      voided_at  = SYSDATETIMEOFFSET(),
      updated_at = SYSDATETIMEOFFSET()
  WHERE sale_id = @sale_id;

  COMMIT TRAN;

  SELECT s.sale_id, s.total_amount, s.item_count, s.payment_method, s.status, s.created_at, s.updated_at, s.voided_at,
         (SELECT COALESCE(SUM(quantity), 0) FROM @lines) AS restored_qty
  FROM dbo.sales s WHERE s.sale_id = @sale_id;
END
GO

-- Edición de una venta (Control → Editar). @items trae la composición final:
-- cantidades nuevas por producto; los productos de la venta ausentes en @items se quitan.
-- Solo se permiten productos que ya forman parte de la venta (precio = snapshot original).
-- Aplica el delta en products.stock_qty, registra ADJUST por producto y recalcula total/ítems.
CREATE OR ALTER PROCEDURE dbo.sp_UpdateSale
  @sale_id BIGINT,
  @items   dbo.SaleItemInput READONLY,
  @notes   NVARCHAR(240) = NULL
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  IF NOT EXISTS (SELECT 1 FROM @items)
    THROW 50003, 'La venta debe conservar al menos un producto. Para quitar todos los ítems, borrá la venta.', 1;

  BEGIN TRAN;

  DECLARE @status VARCHAR(16);
  SELECT @status = status FROM dbo.sales WITH (UPDLOCK, HOLDLOCK) WHERE sale_id = @sale_id;

  IF @status IS NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50007, 'La venta no existe.', 1;
  END
  IF @status <> 'COMPLETED'
  BEGIN
    ROLLBACK TRAN;
    THROW 50008, 'Solo se pueden editar ventas completadas.', 1;
  END

  DECLARE @new TABLE (product_id INT PRIMARY KEY, quantity INT NOT NULL);
  INSERT INTO @new (product_id, quantity)
  SELECT product_id, SUM(quantity) FROM @items GROUP BY product_id;

  IF EXISTS (
    SELECT 1 FROM @new n
    WHERE NOT EXISTS (SELECT 1 FROM dbo.sale_items i WHERE i.sale_id = @sale_id AND i.product_id = n.product_id)
  )
  BEGIN
    ROLLBACK TRAN;
    THROW 50009, 'Solo se pueden modificar o quitar productos que ya forman parte de la venta.', 1;
  END

  -- delta > 0: se vende más (baja stock); delta < 0: se devuelve (sube stock).
  DECLARE @delta TABLE (
    product_id INT PRIMARY KEY, old_qty INT NOT NULL, new_qty INT NOT NULL, delta INT NOT NULL, unit_price_snap DECIMAL(12,2) NOT NULL
  );
  INSERT INTO @delta (product_id, old_qty, new_qty, delta, unit_price_snap)
  SELECT i.product_id, SUM(i.quantity), COALESCE(n.quantity, 0), COALESCE(n.quantity, 0) - SUM(i.quantity), MAX(i.unit_price_snap)
  FROM dbo.sale_items i LEFT JOIN @new n ON n.product_id = i.product_id
  WHERE i.sale_id = @sale_id
  GROUP BY i.product_id, n.quantity;

  IF EXISTS (
    SELECT 1 FROM @delta d
    JOIN dbo.products p WITH (UPDLOCK, HOLDLOCK) ON p.product_id = d.product_id
    WHERE d.delta > 0 AND p.stock_qty < d.delta
  )
  BEGIN
    ROLLBACK TRAN;
    THROW 50002, 'Stock insuficiente para aumentar la cantidad.', 1;
  END

  INSERT INTO dbo.stock_movements (product_id, movement_type, qty_delta, qty_before, qty_after, unit_price_snap, reference_id, notes)
  SELECT p.product_id, 'ADJUST', -d.delta, p.stock_qty, p.stock_qty - d.delta, d.unit_price_snap, @sale_id,
         COALESCE(@notes, CONCAT(N'Edición de venta #', @sale_id))
  FROM @delta d JOIN dbo.products p ON p.product_id = d.product_id
  WHERE d.delta <> 0;

  UPDATE p
  SET p.stock_qty  = p.stock_qty - d.delta,
      p.updated_at = SYSDATETIMEOFFSET()
  FROM dbo.products p JOIN @delta d ON d.product_id = p.product_id
  WHERE d.delta <> 0;

  DELETE i
  FROM dbo.sale_items i JOIN @delta d ON d.product_id = i.product_id
  WHERE i.sale_id = @sale_id AND d.new_qty = 0;

  UPDATE i
  SET i.quantity = d.new_qty
  FROM dbo.sale_items i JOIN @delta d ON d.product_id = i.product_id
  WHERE i.sale_id = @sale_id AND d.new_qty > 0 AND d.delta <> 0;

  UPDATE s
  SET s.total_amount = x.total_amount,
      s.item_count   = x.item_count,
      s.updated_at   = CASE WHEN EXISTS (SELECT 1 FROM @delta WHERE delta <> 0) THEN SYSDATETIMEOFFSET() ELSE s.updated_at END
  FROM dbo.sales s
  CROSS APPLY (SELECT SUM(line_total) AS total_amount, SUM(quantity) AS item_count FROM dbo.sale_items WHERE sale_id = @sale_id) x
  WHERE s.sale_id = @sale_id;

  COMMIT TRAN;

  SELECT sale_id, total_amount, item_count, payment_method, status, created_at, updated_at
  FROM dbo.sales WHERE sale_id = @sale_id;

  SELECT sale_item_id, product_id, barcode_snap, name_snap, unit_price_snap, quantity, line_total
  FROM dbo.sale_items WHERE sale_id = @sale_id ORDER BY sale_item_id;
END
GO

-- Baja de producto (Ver stock → Eliminar). Si tiene historial en sale_items hace baja lógica
-- (is_active = 0, stock a 0 con ADJUST) para no romper los tickets; si no, borrado físico.
CREATE OR ALTER PROCEDURE dbo.sp_DeleteProduct
  @product_id INT,
  @notes      NVARCHAR(240) = NULL
AS
BEGIN
  SET NOCOUNT ON;
  SET XACT_ABORT ON;

  BEGIN TRAN;

  DECLARE @qty INT, @price DECIMAL(12,2), @mode VARCHAR(16);
  SELECT @qty = stock_qty, @price = unit_price
  FROM dbo.products WITH (UPDLOCK, HOLDLOCK)
  WHERE product_id = @product_id;

  IF @qty IS NULL
  BEGIN
    ROLLBACK TRAN;
    THROW 50005, 'El producto no existe.', 1;
  END

  IF EXISTS (SELECT 1 FROM dbo.sale_items WHERE product_id = @product_id)
  BEGIN
    SET @mode = 'DEACTIVATED';
    IF @qty <> 0
      INSERT INTO dbo.stock_movements (product_id, movement_type, qty_delta, qty_before, qty_after, unit_price_snap, notes)
      VALUES (@product_id, 'ADJUST', -@qty, @qty, 0, @price, COALESCE(@notes, N'Baja de producto desde PWA Ver stock'));

    UPDATE dbo.products
    SET is_active  = 0,
        stock_qty  = 0,
        updated_at = SYSDATETIMEOFFSET()
    WHERE product_id = @product_id;
  END
  ELSE
  BEGIN
    SET @mode = 'DELETED';
    DELETE FROM dbo.stock_movements WHERE product_id = @product_id;
    DELETE FROM dbo.products WHERE product_id = @product_id;
  END

  COMMIT TRAN;

  SELECT @product_id AS product_id, @mode AS mode, @qty AS released_qty;
END
GO

-------------------------------------------------------------------------------
-- 4. Vistas
-------------------------------------------------------------------------------
-- Prioridad de reposición para "Ver stock".
CREATE OR ALTER VIEW dbo.vw_StockPriority AS
SELECT
  p.product_id,
  p.barcode,
  p.name,
  p.category,
  p.unit_price,
  p.stock_qty,
  p.low_stock_limit,
  p.mod_stock_limit,
  p.updated_at,
  CASE WHEN p.stock_qty <= p.low_stock_limit THEN 'URGENTE'
       WHEN p.stock_qty <= p.mod_stock_limit THEN 'MODERADO'
       ELSE 'MENOR' END AS priority_level,
  CASE WHEN p.stock_qty <= p.low_stock_limit THEN 1
       WHEN p.stock_qty <= p.mod_stock_limit THEN 2
       ELSE 3 END AS priority_order,
  (SELECT MAX(m.created_at) FROM dbo.stock_movements m WHERE m.product_id = p.product_id) AS last_movement_at
FROM dbo.products p
WHERE p.is_active = 1;
GO

-- KPIs de Control: Hoy, últimos 7 días y últimos 30 días (ventanas móviles)
-- evaluados en hora Argentina (-03:00).
CREATE OR ALTER VIEW dbo.vw_ControlKPIs AS
WITH LocalSales AS (
  SELECT sale_id, total_amount,
         CAST(SWITCHOFFSET(created_at, '-03:00') AS DATE) AS sale_date_ar
  FROM dbo.sales
  WHERE status = 'COMPLETED'
),
TodayRef AS (
  SELECT CAST(SWITCHOFFSET(SYSDATETIMEOFFSET(), '-03:00') AS DATE) AS today_ar
)
SELECT
  t.today_ar,
  COALESCE(SUM(CASE WHEN s.sale_date_ar = t.today_ar THEN s.total_amount END), 0)                    AS today_total,
  COUNT(CASE WHEN s.sale_date_ar = t.today_ar THEN 1 END)                                              AS today_count,
  COALESCE(SUM(CASE WHEN s.sale_date_ar >= DATEADD(DAY, -6, t.today_ar) THEN s.total_amount END), 0)  AS last_7_days_total,
  COUNT(CASE WHEN s.sale_date_ar >= DATEADD(DAY, -6, t.today_ar) THEN 1 END)                            AS last_7_days_count,
  COALESCE(SUM(CASE WHEN s.sale_date_ar >= DATEADD(DAY, -29, t.today_ar) THEN s.total_amount END), 0) AS last_30_days_total,
  COUNT(CASE WHEN s.sale_date_ar >= DATEADD(DAY, -29, t.today_ar) THEN 1 END)                           AS last_30_days_count
FROM TodayRef t
LEFT JOIN LocalSales s ON s.sale_date_ar <= t.today_ar
GROUP BY t.today_ar;
GO
