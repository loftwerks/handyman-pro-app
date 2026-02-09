import { processRecurringServices } from "./db";

/**
 * Recurring Service Scheduler
 * Processes recurring services and generates service requests automatically
 * This should be called periodically (e.g., daily via a cron job)
 */

export async function scheduleRecurringServices() {
  try {
    console.log("[Scheduler] Processing recurring services...");
    await processRecurringServices();
    console.log("[Scheduler] Recurring services processed successfully");
  } catch (error) {
    console.error("[Scheduler] Error processing recurring services:", error);
  }
}

// For development, you can call this manually
// In production, this should be triggered by a cron job or scheduled task service
export async function initializeScheduler() {
  // Run immediately on startup
  await scheduleRecurringServices();

  // Then run daily at midnight
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);

  const timeUntilMidnight = tomorrow.getTime() - now.getTime();

  setTimeout(() => {
    scheduleRecurringServices();
    // Then run every 24 hours
    setInterval(scheduleRecurringServices, 24 * 60 * 60 * 1000);
  }, timeUntilMidnight);

  console.log("[Scheduler] Recurring service scheduler initialized");
}
