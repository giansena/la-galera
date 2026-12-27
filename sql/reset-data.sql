-- Borra TODOS los datos operativos (productos, stock, ventas) y reinicia los correlativos.
-- Mantiene el esquema. Usar solo para limpiar datos de prueba antes de salir a producción.
--   npm run db:reset
SET XACT_ABORT ON;
BEGIN TRAN;
DELETE FROM dbo.sale_items;
DELETE FROM dbo.stock_movements;
DELETE FROM dbo.sales;
DELETE FROM dbo.products;
DBCC CHECKIDENT ('dbo.sale_items', RESEED, 0);
DBCC CHECKIDENT ('dbo.stock_movements', RESEED, 0);
DBCC CHECKIDENT ('dbo.sales', RESEED, 0);
DBCC CHECKIDENT ('dbo.products', RESEED, 0);
COMMIT TRAN;
GO
SELECT (SELECT COUNT(*) FROM dbo.products) AS products, (SELECT COUNT(*) FROM dbo.sales) AS sales,
       (SELECT COUNT(*) FROM dbo.sale_items) AS sale_items, (SELECT COUNT(*) FROM dbo.stock_movements) AS stock_movements;
