-- CreateTable
CREATE TABLE "BlockedPlayer" (
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlockedPlayer_pkey" PRIMARY KEY ("name")
);
