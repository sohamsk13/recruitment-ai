import { buildApp } from "./app.js";
import { sweepExpiredUploads } from "./uploads.js";

const port = Number(process.env.PORT ?? 8000);
// 0.0.0.0 so the same build works in a container or a hosted runtime;
// set HOST=127.0.0.1 to keep it on loopback.
const host = process.env.HOST ?? "0.0.0.0";

// Uploads are temporary: anything an account put here is erased once it is older
// than the retention window, with an audit row per removal. A free instance
// sleeps, so the sweep also runs at startup and catches up on whatever expired
// while it was down.
const SWEEP_MINUTES = Math.max(1, Number(process.env.ATTEST_RETENTION_SWEEP_MINUTES ?? 15));

function sweep(): void {
  sweepExpiredUploads()
    .then((erased) => {
      if (erased.length) {
        process.stdout.write(`retention: erased ${erased.length} uploaded candidate(s)\n`);
      }
    })
    .catch((error: unknown) => {
      process.stderr.write(`retention sweep failed: ${String(error)}\n`);
    });
}

const app = await buildApp();
app
  .listen({ port, host })
  .then(() => {
    process.stdout.write(`attest api listening on http://${host}:${port}\n`);
    sweep();
    setInterval(sweep, SWEEP_MINUTES * 60_000).unref();
  })
  .catch((error) => {
    process.stderr.write(`failed to start: ${error}\n`);
    process.exit(1);
  });
