'use strict';
// Conexión a Azure SQL Database (pool único, lazy, con reintento ante auto-pausa serverless).
// Variables: SQL_SERVER, SQL_DATABASE, SQL_USER, SQL_PASSWORD (App Settings en Azure, .env en local).

const sql = require('mssql');

function readConfig() {
  const { SQL_SERVER, SQL_DATABASE, SQL_USER, SQL_PASSWORD } = process.env;
  const missing = ['SQL_SERVER', 'SQL_DATABASE', 'SQL_USER', 'SQL_PASSWORD'].filter((k) => !process.env[k]);
  if (missing.length) {
    throw new Error(`Faltan variables de entorno para SQL: ${missing.join(', ')}`);
  }
  return {
    server: SQL_SERVER,
    database: SQL_DATABASE,
    user: SQL_USER,
    password: SQL_PASSWORD,
    options: { encrypt: true, trustServerCertificate: false, enableArithAbort: true },
    // La base serverless puede tardar ~30-60 s en despertar tras la auto-pausa.
    connectionTimeout: 60_000,
    requestTimeout: 60_000,
    pool: { min: 0, max: 10, idleTimeoutMillis: 30_000 },
  };
}

let poolPromise = null;

async function getPool() {
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(readConfig())
      .connect()
      .then((pool) => {
        pool.on('error', (err) => {
          console.error('[db] error en pool:', err.message);
          poolPromise = null;
        });
        return pool;
      })
      .catch((err) => {
        poolPromise = null;
        throw err;
      });
  }
  return poolPromise;
}

const WAKE_RETRY_CODES = new Set(['ETIMEOUT', 'ESOCKET', 'ECONNRESET', 'ECONNCLOSED', 'ELOGIN']);

/** Ejecuta `fn(request)` con un reintento si la DB estaba pausada / la conexión se cortó. */
async function withRequest(fn, { retries = 2 } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      const pool = await getPool();
      return await fn(pool.request(), pool);
    } catch (err) {
      const code = err && (err.code || (err.originalError && err.originalError.code));
      // 40613: Database is not currently available (serverless resume)
      const isWake = WAKE_RETRY_CODES.has(code) || err.number === 40613 || err.number === 40197;
      if (!isWake || attempt >= retries) throw err;
      attempt += 1;
      poolPromise = null;
      console.warn(`[db] reintento ${attempt}/${retries} (${code || err.number}): ${err.message}`);
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
}

async function closePool() {
  if (!poolPromise) return;
  const p = poolPromise;
  poolPromise = null;
  try {
    (await p).close();
  } catch {
    // ignorar
  }
}

module.exports = { sql, getPool, withRequest, closePool };
