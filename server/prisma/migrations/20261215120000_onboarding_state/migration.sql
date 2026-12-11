-- Onboarding state, kept per person per team (so a dismissed "Getting started" list follows
-- someone to another device, and an invited person's choice never hides the owner's list).
ALTER TABLE "UserMembership" ADD COLUMN IF NOT EXISTS "onboardingDismissedAt" TIMESTAMP(3);
ALTER TABLE "UserMembership" ADD COLUMN IF NOT EXISTS "setupWizardDoneAt" TIMESTAMP(3);
