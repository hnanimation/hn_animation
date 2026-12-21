import { initApp } from './ui/app.js';
import { initPWA } from './ui/pwa.js';

// Loaded by the module at the end of the body after the update check.
initApp(document.getElementById('app'));
initPWA();
