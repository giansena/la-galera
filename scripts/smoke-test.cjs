'use strict';
// Smoke test de la API de La Galera (local o producción).
// Uso: node scripts/smoke-test.cjs [baseUrl]   (default: https://la-galera-aqcsgdfsegbfdkcu.westus3-01.azurewebsites.net)
// Alta de stock → lectura por código → venta → ajuste → listado → KPIs. Sale con código 1 ante cualquier fallo.

const BASE = (process.argv[2] || 'https://la-galera-aqcsgdfsegbfdkcu.westus3-01.azurewebsites.net').replace(/\/$/, '');
const API = `${BASE}/api`;
const suffix = Date.now().toString().slice(-7);
const barcode = `990000${suffix}`;

let failures = 0;
async function call(method, path, body) {
  const t0 = Date.now();
  const res = await fetch(`${API}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, ms: Date.now() - t0 };
}

function check(label, ok, detail) {
  const mark = ok ? '✔' : '✖';
  console.log(`${mark} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

(async () => {
  console.log(`▶ Smoke test contra ${API}\n`);

  const health = await call('GET', '/health');
  check('GET /health', health.status === 200 && health.data.ok === true, `${health.status} ${JSON.stringify(health.data)} (${health.ms} ms)`);
  if (health.status !== 200) {
    console.error('\nLa API no responde o no conecta a la base. Abortando.');
    process.exit(1);
  }

  const kpi0 = await call('GET', '/control/kpis');
  check('GET /control/kpis (antes)', kpi0.status === 200, JSON.stringify(kpi0.data));

  const stock1 = await call('POST', '/stock', { barcode, name: `Smoke test ${suffix}`, price: 1234.5, quantity: 5 });
  check('POST /stock (alta nuevo producto)', stock1.status === 201 && stock1.data.quantity === 5, `${stock1.status} ${JSON.stringify(stock1.data)}`);
  const productId = stock1.data && stock1.data.id;

  const stock2 = await call('POST', '/stock', { barcode, name: `Smoke test ${suffix}`, price: 1300, quantity: 3 });
  check('POST /stock (suma a existente)', stock2.status === 201 && stock2.data.quantity === 8 && stock2.data.price === 1300, `${stock2.status} ${JSON.stringify(stock2.data)}`);

  const lookup = await call('GET', `/products/${barcode}`);
  check('GET /products/:barcode', lookup.status === 200 && lookup.data.id === productId && lookup.data.quantity === 8, `${lookup.status} ${JSON.stringify(lookup.data)}`);

  const missing = await call('GET', '/products/0000000000000');
  check('GET /products/:barcode inexistente → 404', missing.status === 404, `${missing.status}`);

  const priority = await call('GET', `/stock/priority?q=${suffix}`);
  check('GET /stock/priority?q=', priority.status === 200 && Array.isArray(priority.data) && priority.data.some((p) => p.id === productId && p.priority === 'MODERADO'), `${priority.status} ${JSON.stringify(priority.data)}`);

  const sale = await call('POST', '/sales', { lines: [{ productId: Number(productId), quantity: 2 }], createdAt: new Date().toISOString() });
  check('POST /sales (sp_RecordSale)', sale.status === 201 && /^\d+$/.test(String(sale.data.saleId)) && sale.data.total === 2600, `${sale.status} ${JSON.stringify(sale.data)}`);
  const saleId = sale.data && sale.data.saleId;

  const noStock = await call('POST', '/sales', { lines: [{ productId: Number(productId), quantity: 999 }] });
  check('POST /sales sin stock → 409', noStock.status === 409 && noStock.data.code === 'SQL_50002', `${noStock.status} ${JSON.stringify(noStock.data)}`);

  const after = await call('GET', `/products/${barcode}`);
  check('Stock descontado tras la venta (8 - 2 = 6)', after.status === 200 && after.data.quantity === 6, `${JSON.stringify(after.data)}`);

  const patch = await call('PATCH', `/products/${productId}`, { price: 1350, quantity: 10 });
  check('PATCH /products/:id (ADJUST)', patch.status === 200 && patch.data.price === 1350 && patch.data.quantity === 10, `${patch.status} ${JSON.stringify(patch.data)}`);

  const list = await call('GET', `/sales?page=1&pageSize=20&q=${saleId}`);
  const found = list.status === 200 && list.data.items.find((s) => s.saleId === String(saleId));
  check('GET /sales?q=<sale_id>', Boolean(found) && found.lines.length === 1 && found.lines[0].barcode === barcode, `${list.status} total=${list.data.total} pageSize=${list.data.pageSize}`);

  const listText = await call('GET', `/sales?q=smoke%20test%20${suffix}`);
  check('GET /sales?q=<texto producto>', listText.status === 200 && listText.data.items.some((s) => s.saleId === String(saleId)), `total=${listText.data.total}`);

  const kpi1 = await call('GET', '/control/kpis');
  const deltaToday = kpi1.status === 200 && kpi0.status === 200 ? kpi1.data.today.total - kpi0.data.today.total : NaN;
  check('GET /control/kpis (hoy sube en 2600)', Math.abs(deltaToday - 2600) < 0.01 && kpi1.data.today.count === kpi0.data.today.count + 1, JSON.stringify(kpi1.data));

  console.log(`\n${failures === 0 ? '✔ Todo OK' : `✖ ${failures} fallo(s)`} — producto de prueba: ${barcode} (id ${productId}), venta #${saleId}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error('✖ Error inesperado:', err);
  process.exit(1);
});
