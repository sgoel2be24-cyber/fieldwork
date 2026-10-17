import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
createRoot(document.getElementById('root')!).render(<App />);

// The preview has no service worker. Its schedule runs only while a page is open.
import { inExtension } from './storage';
import { refreshDiscovery } from './discovery';
if (!inExtension()) {
  const tick = () => {
    void refreshDiscovery(false).catch(() => {});
  };
  tick();
  window.setInterval(tick, 30_000);
}
