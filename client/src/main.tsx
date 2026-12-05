import React from 'react';
import { createRoot } from 'react-dom/client';
import { Host } from './views/Host.tsx';
import { Player } from './views/Player.tsx';
import { Screen } from './views/Screen.tsx';
import '@fontsource/fraunces/latin-600.css';
import '@fontsource/fraunces/latin-800.css';
import './styles.css';

const path = window.location.pathname.replace(/\/+$/, '');
const View = path === '/screen' ? Screen : path === '/host' ? Host : Player;
document.body.dataset.view = path === '/screen' ? 'screen' : path === '/host' ? 'host' : 'player';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <View />
  </React.StrictMode>,
);
