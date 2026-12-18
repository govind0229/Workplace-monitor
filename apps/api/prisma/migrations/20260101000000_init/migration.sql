-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'MANAGER', 'EMPLOYEE');

-- CreateTable
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "domain" TEXT,
    "logoUrl" TEXT,
    "officeWifiSsid" TEXT,
    "officeLatitude" DOUBLE PRECISION,
    "officeLongitude" DOUBLE PRECISION,
    "officeGeofenceRadius" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'EMPLOYEE',
    "status" TEXT NOT NULL DEFAULT 'offline',
    "avatarUrl" TEXT,
    "clockInTime" TEXT,
    "clockOutTime" TEXT,
    "lastSeen" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
    "breakIntervalOverride" INTEGER,
    "enforceScreenLockOverride" INTEGER,
    "companyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Policy" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "breakIntervalMinutes" INTEGER NOT NULL DEFAULT 30,
    "enforceScreenLock" INTEGER NOT NULL DEFAULT 1,
    "activeHoursStart" TEXT,
    "activeHoursEnd" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncedSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "localSessionId" TEXT NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3),
    "durationSeconds" INTEGER NOT NULL DEFAULT 0,
    "sessionType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncedSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncedLockEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "localEventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncedLockEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncedAppUsage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "localUsageId" TEXT NOT NULL,
    "appName" TEXT NOT NULL,
    "windowTitle" TEXT,
    "domain" TEXT,
    "durationSeconds" INTEGER NOT NULL DEFAULT 0,
    "date" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncedAppUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimeLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "clockIn" TIMESTAMP(3) NOT NULL,
    "clockOut" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TimeLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Company_domain_key" ON "Company"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_companyId_idx" ON "User"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "Policy_companyId_key" ON "Policy"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "SyncedSession_userId_localSessionId_key" ON "SyncedSession"("userId", "localSessionId");

-- CreateIndex
CREATE INDEX "SyncedSession_userId_startTime_idx" ON "SyncedSession"("userId", "startTime");

-- CreateIndex
CREATE UNIQUE INDEX "SyncedLockEvent_userId_localEventId_key" ON "SyncedLockEvent"("userId", "localEventId");

-- CreateIndex
CREATE INDEX "SyncedLockEvent_userId_timestamp_idx" ON "SyncedLockEvent"("userId", "timestamp");

-- CreateIndex
CREATE UNIQUE INDEX "SyncedAppUsage_userId_localUsageId_key" ON "SyncedAppUsage"("userId", "localUsageId");

-- CreateIndex
CREATE INDEX "SyncedAppUsage_userId_date_idx" ON "SyncedAppUsage"("userId", "date");

-- CreateIndex
CREATE INDEX "TimeLog_userId_clockIn_idx" ON "TimeLog"("userId", "clockIn");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Policy" ADD CONSTRAINT "Policy_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncedSession" ADD CONSTRAINT "SyncedSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncedLockEvent" ADD CONSTRAINT "SyncedLockEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncedAppUsage" ADD CONSTRAINT "SyncedAppUsage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimeLog" ADD CONSTRAINT "TimeLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
