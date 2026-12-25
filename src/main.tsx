import {createRoot} from 'react-dom/client';

// Apply the dark theme before React paints to avoid a light flash on startup.
document.documentElement.classList.add('dark');
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);
