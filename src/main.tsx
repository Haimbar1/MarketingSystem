import './session';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { startVersionCheck } from './versionCheck';

startVersionCheck();

import FilmReview from './components/FilmReview';
import { startFloatingClose } from './floatingClose';

// a popup's X stays in reach when the popup is scrolled
startFloatingClose();

// 🎬 a film sent to the business owner for approval: /?review=<token> — no login, no app around it
const reviewToken = new URLSearchParams(location.search).get('review');
createRoot(document.getElementById('root')!).render(<React.StrictMode>{reviewToken ? <FilmReview token={reviewToken} /> : <App />}</React.StrictMode>);
