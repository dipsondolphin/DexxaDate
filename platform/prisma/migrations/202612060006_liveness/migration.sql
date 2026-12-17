-- AlterTable
ALTER TABLE "verification_checks" ADD COLUMN     "profile_photo_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];
