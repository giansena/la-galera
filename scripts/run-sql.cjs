'use strict';
// Ejecuta un archivo .sql (separado por GO) contra Azure SQL usando las variables de .env.
// Uso: node scripts/run-sql.cjs sql/schema.sql

const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });
const { withRequest, closePool } = require('../deploy/db.cjs');

const file = process.argv[2];
if (!file) {
  console.error('Uso: node scripts/run-sql.cjs <archivo.sql>');
  process.exit(2);
}

const text = fs.readFileSync(path.resolve(file), 'utf8');
const batches = text
  .split(/^\s*GO\s*;?\s*$/im)
  .map((b) => b.trim())
  .filter((b) => b.length > 0);

(async () => {
  const t0 = Date.now();
  console.log(`▶ ${file}: ${batches.length} batch(es) → ${process.env.SQL_SERVER}/${process.env.SQL_DATABASE}`);
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const label = (batch.match(/(CREATE OR ALTER|CREATE|IF OBJECT_ID|IF TYPE_ID)[^\n]*/i) || [batch.slice(0, 60)])[0];
    try {
      const r = await withRequest((req) => req.batch(batch));
      const rows = r.recordset ? ` (${r.recordset.length} filas)` : '';
      console.log(`  ✔ [${i + 1}/${batches.length}] ${label.trim().slice(0, 90)}${rows}`);
      if (r.recordset && r.recordset.length) console.table(r.recordset);
    } catch (err) {
      console.error(`  ✖ [${i + 1}/${batches.length}] ${label.trim().slice(0, 90)}`);
      console.error('    ', err.message);
      await closePool();
      process.exit(1);
    }
  }
  console.log(`✔ Listo en ${Date.now() - t0} ms`);
  await closePool();
})();
