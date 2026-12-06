// Test-only byte-forwarding ingress for backend/test/integration/
// compose.libreoffice-sandbox.yml. Docker cannot publish a port attached only
// to an internal network; this client container is deliberately dual-homed in
// the test stack, exactly as the production document worker is dual-homed in
// core+sandbox. It forwards bytes verbatim and adds no protocol behavior.
import { createServer, connect } from 'node:net';

// The Vitest client half-closes after writing a request, but still expects
// the response bytes. Node server sockets otherwise close both directions on
// that FIN, so half-open behavior is mandatory for a byte-forwarding proxy.
const server = createServer({ allowHalfOpen: true }, (client) => {
  const upstream = connect({ host: 'libreoffice-sandbox', port: 8080 });
  client.once('error', () => upstream.destroy());
  upstream.once('error', () => client.destroy());
  client.pipe(upstream);
  upstream.pipe(client);
});

server.listen(8081, '0.0.0.0');
