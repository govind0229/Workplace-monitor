require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { Pool } = require('pg');

const globalForPrisma = global;

function createPrismaClient() {
  const dbUrl = process.env.DATABASE_URL || '';

  if (dbUrl.startsWith('prisma+postgres://') || dbUrl.startsWith('prisma://')) {
    return new PrismaClient({
      accelerateUrl: dbUrl
    });
  }

  // Standard PostgreSQL connection with driver adapter
  const pool = new Pool({
    connectionString: dbUrl || 'postgresql://postgres:postgres@localhost:5432/workplace_cloud'
  });
  const adapter = new PrismaPg(pool);
  return new PrismaClient({ adapter });
}

const prisma = globalForPrisma.prisma || createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

module.exports = prisma;
