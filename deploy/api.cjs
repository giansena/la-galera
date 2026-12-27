'use strict';
// API REST de La Galera sobre Azure SQL (Express router montado en /api).

const express = require('express');
const { sql, withRequest } = require('./db.cjs');

const router = express.Router();
router.use(express.json({ limit: '256kb' }));

// --- Helpers ----------------------------------------------------------------

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function toNumber(v) {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function toIso(v) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function mapProduct(row) {
  return {
    id: String(row.product_id),
    barcode: row.barcode,
    name: row.name,
    category: row.category ?? null,
    price: toNumber(row.unit_price),
    quantity: toNumber(row.stock_qty),
    updatedAt: toIso(row.updated_at),
    priority: row.priority_level ?? undefined,
    priorityOrder: row.priority_order ?? undefined,
  };
}

function parseIntParam(value, { name, min = 1, max = Number.MAX_SAFE_INTEGER, fallback } = {}) {
  if (value === undefined || value === '') {
    if (fallback !== undefined) return fallback;
    throw new HttpError(400, `Falta el parámetro ${name}.`, 'BAD_REQUEST');
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, `El parámetro ${name} no es válido.`, 'BAD_REQUEST');
  }
  return n;
}

function parseMoney(value, name) {
  const n = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `El campo ${name} no es válido.`, 'BAD_REQUEST');
  return Math.round(n * 100) / 100;
}

function requireString(value, name, max = 160) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) throw new HttpError(400, `El campo ${name} es obligatorio.`, 'BAD_REQUEST');
  if (s.length > max) throw new HttpError(400, `El campo ${name} supera ${max} caracteres.`, 'BAD_REQUEST');
  return s;
}

// --- Health -----------------------------------------------------------------

router.get(
  '/health',
  asyncRoute(async (_req, res) => {
    const t0 = Date.now();
    try {
      const r = await withRequest((req) => req.query('SELECT DB_NAME() AS db, SYSDATETIMEOFFSET() AS now'));
      res.json({ ok: true, db: r.recordset[0].db, now: toIso(r.recordset[0].now), latencyMs: Date.now() - t0 });
    } catch (err) {
      // Diagnóstico operativo: código y mensaje del driver (sin credenciales).
      console.error('[health] sin conexión a SQL:', err);
      res.status(503).json({
        ok: false,
        code: err.code || (err.originalError && err.originalError.code) || null,
        number: err.number || (err.originalError && err.originalError.info && err.originalError.info.number) || null,
        error: String(err.message || err).slice(0, 500),
        latencyMs: Date.now() - t0,
      });
    }
  }),
);

// --- Productos --------------------------------------------------------------

/** GET /api/products/:barcode → producto activo por código de barras. */
router.get(
  '/products/:barcode',
  asyncRoute(async (req, res) => {
    const barcode = requireString(req.params.barcode, 'barcode', 64);
    const r = await withRequest((q) =>
      q.input('barcode', sql.NVarChar(64), barcode).query(
        `SELECT product_id, barcode, name, category, unit_price, stock_qty, updated_at
         FROM dbo.products WHERE barcode = @barcode AND is_active = 1`,
      ),
    );
    if (!r.recordset.length) throw new HttpError(404, 'Producto no encontrado.', 'NOT_FOUND');
    res.json(mapProduct(r.recordset[0]));
  }),
);

/** PATCH /api/products/:id { name?, price?, quantity? } → sp_AdjustProduct (registra ADJUST). */
router.patch(
  '/products/:id',
  asyncRoute(async (req, res) => {
    const id = parseIntParam(req.params.id, { name: 'id' });
    const body = req.body || {};
    const name = body.name !== undefined ? requireString(body.name, 'name') : null;
    const price = body.price !== undefined && body.price !== null ? parseMoney(body.price, 'price') : null;
    const quantity =
      body.quantity !== undefined && body.quantity !== null
        ? parseIntParam(body.quantity, { name: 'quantity', min: 0, max: 2_000_000_000 })
        : null;
    if (name === null && price === null && quantity === null) {
      throw new HttpError(400, 'No hay cambios para aplicar.', 'BAD_REQUEST');
    }

    const r = await withRequest((q) =>
      q
        .input('product_id', sql.Int, id)
        .input('name', sql.NVarChar(160), name)
        .input('unit_price', sql.Decimal(12, 2), price)
        .input('stock_qty', sql.Int, quantity)
        .input('notes', sql.NVarChar(240), body.notes ? String(body.notes).slice(0, 240) : null)
        .execute('dbo.sp_AdjustProduct'),
    );
    res.json(mapProduct(r.recordset[0]));
  }),
);

/** DELETE /api/products/:id → sp_DeleteProduct (baja lógica si tiene ventas; física si no). */
router.delete(
  '/products/:id',
  asyncRoute(async (req, res) => {
    const id = parseIntParam(req.params.id, { name: 'id' });
    const r = await withRequest((q) =>
      q
        .input('product_id', sql.Int, id)
        .input('notes', sql.NVarChar(240), null)
        .execute('dbo.sp_DeleteProduct'),
    );
    const row = r.recordset[0];
    res.json({
      id: String(row.product_id),
      mode: row.mode === 'DELETED' ? 'deleted' : 'deactivated',
      releasedQty: toNumber(row.released_qty) ?? 0,
    });
  }),
);

// --- Stock ------------------------------------------------------------------

/** POST /api/stock { barcode, name, price, quantity, category? } → sp_AddStockEntry. */
router.post(
  '/stock',
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const barcode = requireString(body.barcode, 'barcode', 64);
    const name = requireString(body.name, 'name');
    const price = parseMoney(body.price, 'price');
    const quantity = parseIntParam(body.quantity, { name: 'quantity', min: 1, max: 2_000_000_000 });
    const category = typeof body.category === 'string' && body.category.trim() ? body.category.trim().slice(0, 80) : null;

    const r = await withRequest((q) =>
      q
        .input('barcode', sql.NVarChar(64), barcode)
        .input('name', sql.NVarChar(160), name)
        .input('unit_price', sql.Decimal(12, 2), price)
        .input('quantity', sql.Int, quantity)
        .input('category', sql.NVarChar(80), category)
        .input('notes', sql.NVarChar(240), body.notes ? String(body.notes).slice(0, 240) : 'Ingreso desde PWA Agregar stock')
        .execute('dbo.sp_AddStockEntry'),
    );
    const row = r.recordset[0];
    res.status(201).json({ ...mapProduct(row), movementId: String(row.movement_id) });
  }),
);

/** GET /api/stock/priority?q= → vw_StockPriority ordenada por prioridad y nombre. */
router.get(
  '/stock/priority',
  asyncRoute(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const r = await withRequest((rq) =>
      rq.input('q', sql.NVarChar(102), q ? `%${q}%` : null).query(
        `SELECT product_id, barcode, name, category, unit_price, stock_qty, updated_at, priority_level, priority_order
         FROM dbo.vw_StockPriority
         WHERE @q IS NULL OR name COLLATE Latin1_General_CI_AI LIKE @q OR barcode LIKE @q OR category COLLATE Latin1_General_CI_AI LIKE @q
         ORDER BY priority_order, name`,
      ),
    );
    res.json(r.recordset.map(mapProduct));
  }),
);

// --- Ventas -----------------------------------------------------------------

/** POST /api/sales { lines:[{productId, quantity}], paymentMethod?, createdAt? } → sp_RecordSale. */
router.post(
  '/sales',
  asyncRoute(async (req, res) => {
    const body = req.body || {};
    const lines = Array.isArray(body.lines) ? body.lines : Array.isArray(body.items) ? body.items : [];
    if (!lines.length) throw new HttpError(400, 'La venta debe contener al menos un producto.', 'BAD_REQUEST');

    const tvp = buildSaleItemsTvp(lines);

    const paymentMethod = typeof body.paymentMethod === 'string' && body.paymentMethod.trim() ? body.paymentMethod.trim().slice(0, 20).toUpperCase() : 'EFECTIVO';
    const createdAt = body.createdAt ? new Date(body.createdAt) : null;
    const createdAtValid = createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt : null;

    const r = await withRequest((q) =>
      q
        .input('payment_method', sql.VarChar(20), paymentMethod)
        .input('items', tvp)
        .input('created_at', sql.DateTimeOffset, createdAtValid)
        .execute('dbo.sp_RecordSale'),
    );
    const row = r.recordset[0];
    res.status(201).json({
      saleId: String(row.sale_id),
      saleNumber: Number(row.sale_id),
      total: toNumber(row.total_amount),
      itemCount: toNumber(row.item_count),
      paymentMethod: row.payment_method,
      status: row.status,
      createdAt: toIso(row.created_at),
    });
  }),
);

/** GET /api/sales?page=1&pageSize=20&q= → ventas con sus ítems, de la más reciente a la más antigua. */
router.get(
  '/sales',
  asyncRoute(async (req, res) => {
    const page = parseIntParam(req.query.page, { name: 'page', min: 1, max: 100_000, fallback: 1 });
    const pageSize = parseIntParam(req.query.pageSize, { name: 'pageSize', min: 1, max: 100, fallback: 20 });
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';

    // Búsqueda: número de venta, texto (producto/código) o monto (total o unitario).
    const digits = rawQ.replace(/\D/g, '');
    const numberMatch = rawQ.match(/^(?:venta\s*)?#?\s*(?:b-?)?0*(\d+)$/i);
    const saleIdQ = numberMatch ? Number(numberMatch[1]) : null;
    const amountQ = (() => {
      const s = rawQ.replace(/^\s*\$/, '').trim();
      if (!s) return null;
      const normalized = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s;
      const n = Number(normalized);
      return Number.isFinite(n) ? n : null;
    })();

    const r = await withRequest((q) =>
      q
        .input('offset', sql.Int, (page - 1) * pageSize)
        .input('limit', sql.Int, pageSize)
        .input('q', sql.NVarChar(102), rawQ ? `%${rawQ}%` : null)
        .input('digits', sql.NVarChar(102), digits.length >= 4 ? `%${digits}%` : null)
        .input('saleId', sql.BigInt, saleIdQ)
        .input('amount', sql.Decimal(12, 2), amountQ)
        .query(
          `WITH Matched AS (
             SELECT s.sale_id, s.total_amount, s.item_count, s.payment_method, s.status, s.created_at
             FROM dbo.sales s
             WHERE s.status = 'COMPLETED'
               AND (
                 @q IS NULL
                 OR (@saleId IS NOT NULL AND s.sale_id = @saleId)
                 OR (@amount IS NOT NULL AND s.total_amount = @amount)
                 OR EXISTS (
                   SELECT 1 FROM dbo.sale_items i
                   WHERE i.sale_id = s.sale_id
                     AND (i.name_snap COLLATE Latin1_General_CI_AI LIKE @q OR i.barcode_snap LIKE @q
                          OR (@digits IS NOT NULL AND i.barcode_snap LIKE @digits)
                          OR (@amount IS NOT NULL AND (i.unit_price_snap = @amount OR i.line_total = @amount)))
                 )
               )
           )
           SELECT COUNT(*) AS total FROM Matched;

           WITH Matched AS (
             SELECT s.sale_id, s.total_amount, s.item_count, s.payment_method, s.status, s.created_at
             FROM dbo.sales s
             WHERE s.status = 'COMPLETED'
               AND (
                 @q IS NULL
                 OR (@saleId IS NOT NULL AND s.sale_id = @saleId)
                 OR (@amount IS NOT NULL AND s.total_amount = @amount)
                 OR EXISTS (
                   SELECT 1 FROM dbo.sale_items i
                   WHERE i.sale_id = s.sale_id
                     AND (i.name_snap COLLATE Latin1_General_CI_AI LIKE @q OR i.barcode_snap LIKE @q
                          OR (@digits IS NOT NULL AND i.barcode_snap LIKE @digits)
                          OR (@amount IS NOT NULL AND (i.unit_price_snap = @amount OR i.line_total = @amount)))
                 )
               )
           ),
           Page AS (
             SELECT * FROM Matched ORDER BY created_at DESC, sale_id DESC
             OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
           )
           SELECT p.sale_id, p.total_amount, p.item_count, p.payment_method, p.status, p.created_at,
                  i.sale_item_id, i.product_id, i.barcode_snap, i.name_snap, i.unit_price_snap, i.quantity, i.line_total
           FROM Page p
           LEFT JOIN dbo.sale_items i ON i.sale_id = p.sale_id
           ORDER BY p.created_at DESC, p.sale_id DESC, i.sale_item_id;`,
        ),
    );

    const total = Number(r.recordsets[0][0].total);
    const items = groupSaleRows(r.recordsets[1]);
    res.json({ page, pageSize, total, hasMore: page * pageSize < total, items });
  }),
);

/** Agrupa filas cabecera+ítem (LEFT JOIN) en ventas con sus líneas, preservando el orden. */
function groupSaleRows(rows) {
  const sales = new Map();
  for (const row of rows) {
    const key = String(row.sale_id);
    if (!sales.has(key)) sales.set(key, mapSaleHeader(row));
    if (row.sale_item_id != null) sales.get(key).lines.push(mapSaleLine(row));
  }
  return Array.from(sales.values());
}

function mapSaleHeader(row) {
  return {
    saleId: String(row.sale_id),
    saleNumber: Number(row.sale_id),
    total: toNumber(row.total_amount),
    itemCount: toNumber(row.item_count),
    paymentMethod: row.payment_method,
    status: row.status,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    lines: [],
  };
}

function mapSaleLine(row) {
  return {
    productId: String(row.product_id),
    barcode: row.barcode_snap,
    name: row.name_snap,
    unitPrice: toNumber(row.unit_price_snap),
    quantity: toNumber(row.quantity),
    lineTotal: toNumber(row.line_total),
  };
}

async function loadSale(saleId) {
  const r = await withRequest((q) =>
    q.input('saleId', sql.BigInt, saleId).query(
      `SELECT s.sale_id, s.total_amount, s.item_count, s.payment_method, s.status, s.created_at, s.updated_at,
              i.sale_item_id, i.product_id, i.barcode_snap, i.name_snap, i.unit_price_snap, i.quantity, i.line_total
       FROM dbo.sales s
       LEFT JOIN dbo.sale_items i ON i.sale_id = s.sale_id
       WHERE s.sale_id = @saleId
       ORDER BY i.sale_item_id`,
    ),
  );
  const [sale] = groupSaleRows(r.recordset);
  if (!sale) throw new HttpError(404, 'La venta no existe.', 'NOT_FOUND');
  return sale;
}

function buildSaleItemsTvp(lines) {
  const tvp = new sql.Table('dbo.SaleItemInput');
  tvp.columns.add('product_id', sql.Int, { nullable: false });
  tvp.columns.add('quantity', sql.Int, { nullable: false });
  for (const line of lines) {
    const productId = parseIntParam(line.productId ?? line.product_id, { name: 'productId' });
    const quantity = parseIntParam(line.quantity, { name: 'quantity', min: 1, max: 1_000_000 });
    tvp.rows.add(productId, quantity);
  }
  return tvp;
}

/** GET /api/sales/:id → una venta con sus ítems (cualquier estado). */
router.get(
  '/sales/:id',
  asyncRoute(async (req, res) => {
    const id = parseIntParam(req.params.id, { name: 'id' });
    res.json(await loadSale(id));
  }),
);

/**
 * PATCH /api/sales/:id { lines:[{productId, quantity}] } → sp_UpdateSale.
 * `lines` es la composición final de la venta: los productos ausentes se quitan.
 */
router.patch(
  '/sales/:id',
  asyncRoute(async (req, res) => {
    const id = parseIntParam(req.params.id, { name: 'id' });
    const body = req.body || {};
    const lines = Array.isArray(body.lines) ? body.lines : [];
    if (!lines.length) {
      throw new HttpError(400, 'La venta debe conservar al menos un producto. Para quitar todos los ítems, borrá la venta.', 'BAD_REQUEST');
    }
    await withRequest((q) =>
      q
        .input('sale_id', sql.BigInt, id)
        .input('items', buildSaleItemsTvp(lines))
        .input('notes', sql.NVarChar(240), body.notes ? String(body.notes).slice(0, 240) : null)
        .execute('dbo.sp_UpdateSale'),
    );
    res.json(await loadSale(id));
  }),
);

/** DELETE /api/sales/:id → sp_DeleteSale (anula la venta y repone el stock). */
router.delete(
  '/sales/:id',
  asyncRoute(async (req, res) => {
    const id = parseIntParam(req.params.id, { name: 'id' });
    const r = await withRequest((q) =>
      q
        .input('sale_id', sql.BigInt, id)
        .input('notes', sql.NVarChar(240), null)
        .execute('dbo.sp_DeleteSale'),
    );
    const row = r.recordset[0];
    res.json({
      saleId: String(row.sale_id),
      saleNumber: Number(row.sale_id),
      status: row.status,
      total: toNumber(row.total_amount),
      itemCount: toNumber(row.item_count),
      restoredQty: toNumber(row.restored_qty) ?? 0,
      voidedAt: toIso(row.voided_at),
    });
  }),
);

// --- Control ----------------------------------------------------------------

/** GET /api/control/kpis → vw_ControlKPIs (hora Argentina -03:00). */
router.get(
  '/control/kpis',
  asyncRoute(async (_req, res) => {
    const r = await withRequest((q) => q.query('SELECT * FROM dbo.vw_ControlKPIs'));
    const k = r.recordset[0] || {};
    res.json({
      todayDate: k.today_ar ? toIso(k.today_ar).slice(0, 10) : null,
      timeZone: '-03:00',
      today: { total: toNumber(k.today_total) ?? 0, count: toNumber(k.today_count) ?? 0 },
      last7Days: { total: toNumber(k.last_7_days_total) ?? 0, count: toNumber(k.last_7_days_count) ?? 0 },
      last30Days: { total: toNumber(k.last_30_days_total) ?? 0, count: toNumber(k.last_30_days_count) ?? 0 },
    });
  }),
);

// --- 404 y errores ----------------------------------------------------------

router.use((_req, res) => {
  res.status(404).json({ error: 'Recurso no encontrado.', code: 'NOT_FOUND' });
});

// Errores THROW 5000x de los SPs → 409/400 con el mensaje de negocio.
const SP_ERROR_STATUS = { 50001: 400, 50002: 409, 50003: 400, 50004: 400, 50005: 404, 50006: 400, 50007: 404, 50008: 409, 50009: 400 };

// eslint-disable-next-line no-unused-vars
router.use((err, _req, res, _next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'JSON inválido.', code: 'BAD_JSON' });
  }
  const spStatus = err && SP_ERROR_STATUS[err.number];
  if (spStatus) {
    return res.status(spStatus).json({ error: err.message, code: `SQL_${err.number}` });
  }
  if (err && err.number === 2627) {
    return res.status(409).json({ error: 'Ya existe un producto con ese código de barras.', code: 'DUPLICATE' });
  }
  console.error('[api] error no controlado:', err);
  const dbDown = err && (err.code === 'ETIMEOUT' || err.code === 'ESOCKET' || err.code === 'ELOGIN' || err.number === 40613);
  res.status(dbDown ? 503 : 500).json({
    error: dbDown ? 'La base de datos no está disponible en este momento.' : 'Error interno del servidor.',
    code: dbDown ? 'DB_UNAVAILABLE' : 'INTERNAL',
  });
});

module.exports = router;
