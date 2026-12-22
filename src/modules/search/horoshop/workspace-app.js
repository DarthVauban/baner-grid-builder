import { readFileSync } from 'node:fs';
import { mountParameterPanel } from './parameter-mcp-app.js';

// The MCP resource is self-contained. No remote scripts, styles or direct API requests.
const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');
export const workspaceAppHtml = source('./photo-mcp-app.html')
  .replace('/* parameter styles */', () => source('./parameter-mcp-app.css'))
  .replace('/* parameter dashboard */', () => mountParameterPanel.toString());
