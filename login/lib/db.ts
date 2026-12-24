// Shared Postgres pool: one pool per server process, reused across routes.
import { Pool } from "pg";

const globalForPg = globalThis as unknown as { __pgPool?: Pool };

// getPool returns the cached pool so dev hot-reloads don't leak connections.
export function getPool(): Pool {
  if (!globalForPg.__pgPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    globalForPg.__pgPool = new Pool({ connectionString, max: 10 });
  }
  return globalForPg.__pgPool;
}
