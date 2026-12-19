import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './style.css';

const path = window.location.pathname.replace(/\/$/, '');
const page = path === '/viewer' ? 'viewer' : path === '/reviewer' ? 'reviewer' : path === '/staff-sources' ? 'staff' : 'login';
createRoot(document.getElementById('root')!).render(<App page={page} />);
