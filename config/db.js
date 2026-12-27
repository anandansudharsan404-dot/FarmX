require("dotenv").config();
const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required. Set the Supabase PostgreSQL connection string.");
}

// pg can replace the explicit TLS options when SSL parameters are in the URL.
const databaseUrl = new URL(process.env.DATABASE_URL);
const { readFileSync } = require("fs");
function readTlsFile(parameter) {
  const file = databaseUrl.searchParams.get(parameter);
  return file ? readFileSync(file, "utf8") : undefined;
}
const ca = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n") || readTlsFile("sslrootcert");
const cert = readTlsFile("sslcert");
const key = readTlsFile("sslkey");
for (const parameter of ["sslmode", "ssl", "uselibpqcompat", "sslcert", "sslkey", "sslrootcert"]) {
  databaseUrl.searchParams.delete(parameter);
}
const pool = new Pool({
  connectionString: databaseUrl.toString(),
  ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}), ...(cert ? { cert } : {}), ...(key ? { key } : {}) },
  max: Number(process.env.DB_POOL_MAX || 5),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on("error", (error) => {
  console.error("[PostgreSQL] Idle client error:", error.message);
});

function toPostgres(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

async function runQuery(client, sql, params = []) {
  const isInsert = /^\s*INSERT\s+INTO\b/i.test(sql);
  let statement = toPostgres(sql);
  if (isInsert && !/\bRETURNING\b/i.test(statement)) statement += " RETURNING id";
  const result = await client.query(statement, params);
  if (isInsert) return [{ insertId: result.rows[0]?.id ?? null }];
  return [result.rows];
}

module.exports = {
  pool,
  query(sql, params = []) {
    return runQuery(pool, sql, params);
  },
  async getConnection() {
    const client = await pool.connect();
    return {
      query(sql, params = []) { return runQuery(client, sql, params); },
      beginTransaction() { return client.query("BEGIN"); },
      commit() { return client.query("COMMIT"); },
      rollback() { return client.query("ROLLBACK"); },
      release() { client.release(); }
    };
  },
  end() { return pool.end(); }
};
