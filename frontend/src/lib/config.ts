/**
 * config.ts
 * Central configuration for all backend URLs.
 *
 * In local dev:   NEXT_PUBLIC_BACKEND_URL is not set → falls back to http://localhost:4000
 * In Docker/Azure: NEXT_PUBLIC_BACKEND_URL is set at build time to the VM's public IP
 *
 * WS URL converts http→ws and https→wss automatically.
 */

const RAW = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';

// Strip trailing slash
export const API_BASE = RAW.replace(/\/$/, '');

// Convert HTTP → WS for WebSocket connections
export const WS_BASE = API_BASE
  .replace(/^https:\/\//, 'wss://')
  .replace(/^http:\/\//,  'ws://');
