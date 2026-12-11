// One retry for a read that failed because the database connection dropped.
//
// The Neon pool keeps WebSocket connections open between requests. When one
// of them dies while idle (the compute scaled to zero, the proxy dropped it),
// the next query on it fails with a bare WebSocket `ErrorEvent` before it ever
// reached Postgres; a second try gets a fresh connection. Seen in `pnpm dev`
// on two Next versions as "Error: ErrorEvent" from a cached read, which the
// gallery reported as "query failed".
//
// Only reads are retried, and only on a connection-level error: a write that
// failed midway may have committed, and repeating it is not ours to decide.

import type { PrismaClient } from "./generated/prisma/client";

const READ_OPERATIONS = new Set([
  "findMany", "findFirst", "findFirstOrThrow", "findUnique", "findUniqueOrThrow",
  "count", "aggregate", "groupBy",
]);

const CONNECTION_MESSAGE =
  /ErrorEvent|Connection terminated|connection.*(closed|reset|ended)|ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|WebSocket/i;

/** Whether an error says the connection broke, rather than that the query was wrong. */
export function isConnectionError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth++) {
    if (typeof current !== "object") return CONNECTION_MESSAGE.test(String(current));
    const e = current as { constructor?: { name?: string }; message?: unknown; cause?: unknown; error?: unknown };
    if (e.constructor?.name === "ErrorEvent") return true;
    if (typeof e.message === "string" && CONNECTION_MESSAGE.test(e.message)) return true;
    // A wrapper keeps the original in `cause`; an ErrorEvent in `error`.
    current = e.cause ?? e.error;
  }
  return false;
}

/** The SQL of a raw query's arguments, as a client extension receives them; "" if unknown. */
export function rawSqlText(args: unknown): string {
  const first = Array.isArray(args) ? args[0] : args;
  if (Array.isArray(first)) return first.join("?"); // tagged template: [strings, ...values]
  if (first && typeof first === "object") {
    const sql = first as { strings?: unknown; sql?: unknown };
    if (Array.isArray(sql.strings)) return sql.strings.join("?"); // Prisma.sql`…`
    if (typeof sql.sql === "string") return sql.sql;
  }
  return typeof first === "string" ? first : "";
}

/** A statement that only reads: SELECT or WITH, nothing that changes or locks rows. */
export function isReadOnlySql(sql: string): boolean {
  const text = sql.trimStart().toUpperCase();
  return /^(SELECT|WITH)\b/.test(text) && !/\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|NEXTVAL|SETVAL)\b/.test(text);
}

/** Whether an operation (a model method, or `$queryRaw` with its args) may be retried. */
export function isRetryableRead(model: string | undefined, operation: string, args: unknown): boolean {
  if (model) return READ_OPERATIONS.has(operation);
  return operation === "$queryRaw" && isReadOnlySql(rawSqlText(args));
}

/** Runs `run`, and once more if it failed on a dropped connection. */
export async function retryOnDroppedConnection<T>(run: () => Promise<T>, what: string): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isConnectionError(error)) throw error;
    console.warn(`database connection dropped during ${what}; retrying once`);
    return run();
  }
}

/**
 * The client, with every retryable read wrapped in one retry. A query-only
 * extension changes no type, so the result is typed as the plain client and
 * `Prisma.TransactionClient` parameters keep accepting it.
 */
export function withReadRetry(client: PrismaClient): PrismaClient {
  return client.$extends({
    query: {
      $allOperations({ model, operation, args, query }) {
        if (!isRetryableRead(model, operation, args)) return query(args);
        return retryOnDroppedConnection(() => query(args), model ? `${model}.${operation}` : operation);
      },
    },
  }) as unknown as PrismaClient;
}
