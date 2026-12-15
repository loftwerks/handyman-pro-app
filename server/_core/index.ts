import "dotenv/config";
import { createServer } from "http";
import net from "net";
import { createApp } from "./app";
import { initializeScheduler } from "../recurring-scheduler";

/**
 * Long-running server entrypoint (local dev via `pnpm dev:server`,
 * production via `pnpm build && pnpm start`). The Express app itself
 * lives in ./app.ts so the Vercel serverless function
 * (api/[...path].ts) can serve the same routes without listen() or
 * the scheduler.
 */

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const app = createApp();
  const server = createServer(app);

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  // Start the recurring-services + appointment-reminder scheduler. It runs a
  // tick immediately on startup, then daily at midnight.
  await initializeScheduler();

  server.listen(port, () => {
    console.log(`[api] server listening on port ${port}`);
  });
}

startServer().catch(console.error);
