import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

function SpikeHarness() {
  return (
    <main className="lexon-taskpane">
      <h1>Lexon</h1>
      <p>Word add-in static bundle harness.</p>
    </main>
  );
}

function render() {
  const element = document.getElementById('root');
  if (!element) return;
  createRoot(element).render(
    <StrictMode>
      <SpikeHarness />
    </StrictMode>,
  );
}

if (typeof Office === 'undefined') render();
else void Office.onReady().then(render);
