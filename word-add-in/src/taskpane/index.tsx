import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { TaskpaneController } from './controller.js';

function render() {
  const element = document.getElementById('root');
  if (!element) return;
  createRoot(element).render(
    <StrictMode>
      <TaskpaneController />
    </StrictMode>,
  );
}

if (typeof Office === 'undefined') render();
else void Office.onReady().then(render);
