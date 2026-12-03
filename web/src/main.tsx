import { render } from 'preact';
import { App } from './app';
import { UpdateNotice } from './update';
import './style.css';

render(<><App /><UpdateNotice /></>, document.getElementById('app')!);

// The service worker (web/public/sw.js): notifications, and the offline page and saved app list. Without one, or if
// it fails to register, the app works the same, online only.
navigator.serviceWorker?.register('/sw.js').catch(() => {});
