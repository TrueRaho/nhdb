// Prisma 7 client. Uses @prisma/adapter-neon (PrismaNeon → a Neon WebSocket
// Pool) so it works in serverless environments while still supporting
// interactive transactions. Singleton across hot reloads in dev.

import { PrismaClient } from "./generated/prisma/client";
import { PrismaNeon } from "@prisma/adapter-neon";
import { env } from "./env";
import { withReadRetry } from "./db-retry";

function build(): PrismaClient {
  const adapter = new PrismaNeon({ connectionString: env.DATABASE_URL });
  // A read that hit a connection the pool still thought was alive is tried
  // once more (lib/db-retry.ts); writes never are.
  return withReadRetry(new PrismaClient({ adapter }));
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? build();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
