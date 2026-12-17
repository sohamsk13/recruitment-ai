import { buildApp } from "./app.js";

const port = Number(process.env.PORT ?? 8000);
// 0.0.0.0 so the same build works in a container or a hosted runtime;
// set HOST=127.0.0.1 to keep it on loopback.
const host = process.env.HOST ?? "0.0.0.0";

const app = await buildApp();
app
  .listen({ port, host })
  .then(() => {
    process.stdout.write(`attest api listening on http://${host}:${port}\n`);
  })
  .catch((error) => {
    process.stderr.write(`failed to start: ${error}\n`);
    process.exit(1);
  });
