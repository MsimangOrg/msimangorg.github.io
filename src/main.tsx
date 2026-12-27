import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

const root = createRoot(document.getElementById('root')!);
const show = (backend?: Parameters<typeof App>[0]['backend']) => root.render(<StrictMode><App backend={backend} /></StrictMode>);

// Another website could put this one in a frame and catch your taps. In a frame it stays empty.
if (window.top !== window.self) throw new Error('This app does not open inside another website.');

// Made-up figures for trying the screens. This never becomes part of the published app.
if (import.meta.env.DEV && new URLSearchParams(location.search).has('demo')) {
  void import('./data/demo.ts').then(({ demoBackend }) => show(demoBackend()));
} else {
  show();
}
