import React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { LookupPopup } from './windows/LookupPopup';
import { MainApp } from './windows/MainApp';
import { SnipOverlay } from './windows/SnipOverlay';
import { TriggerBadge } from './windows/TriggerBadge';

const params = new URLSearchParams(window.location.search);
const windowType = params.get('window') ?? 'main';

if (windowType === 'trigger' || windowType === 'popup') {
  document.body.classList.add('window-transparent');
} else if (windowType === 'snip') {
  document.body.classList.add('window-snip');
} else {
  document.body.classList.add('window-main');
}

function renderWindow() {
  switch (windowType) {
    case 'trigger':
      return <TriggerBadge />;
    case 'popup':
      return <LookupPopup />;
    case 'snip':
      return <SnipOverlay />;
    default:
      return <MainApp />;
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<React.StrictMode>{renderWindow()}</React.StrictMode>);
}
