import { createRoot } from 'react-dom/client';
import '../../design/tokens.css';
import '../../design/app.css';
import { App } from './App.tsx';

let saved: string | undefined; try { saved = localStorage.clipTheme; } catch { /* private window */ }
document.documentElement.dataset.theme = saved ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
createRoot(document.getElementById('root')!).render(<App />);
