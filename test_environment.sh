#!/bin/bash

# Exit immediately if a command exits with a non-zero status
set -e

echo "=============================================="
echo "    Workplace Monitor - Environment Test      "
echo "=============================================="

echo -e "\n[1/3] Installing monorepo dependencies (npm install)..."
npm install

echo -e "\n[2/3] Validating PostgreSQL Database Schema..."
cd apps/api
npx prisma format
npx prisma validate
echo "✅ Prisma schema is perfectly valid!"
cd ../..

echo -e "\n[3/3] Starting Servers..."
echo "=============================================="
echo "Starting API Server on port 3001..."
(cd apps/api && npx nodemon index.js) &
API_PID=$!

echo "Starting Web Dashboard on port 3000..."
(cd apps/web && npm run dev) &
WEB_PID=$!

echo "=============================================="
echo "Servers are starting up! Press Ctrl+C to stop."
echo "=============================================="

# Wait for background processes
wait $API_PID $WEB_PID
