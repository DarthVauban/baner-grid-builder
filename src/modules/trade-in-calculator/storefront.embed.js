import { installTradeInHeader, tradeInHeaderStyles } from './header.embed.js';
import { mountTradeInFrame, tradeInDesktopLayoutStyles } from './widget.embed.js';

export const tradeInStorefrontEmbedPath = '/api/public/trade-in-calculators/storefront.js';
export const tradeInStorefrontConfigPath = '/api/public/trade-in-calculators/storefront-config';

function installTradeInStorefront(target, { configPath, headerStyles, desktopLayoutStyles }, mountHeader, mountFrame) {
  const { document, location } = target;
  const script = document.currentScript;
  if (!script) return;
  const workspace = new URL(script.src).origin;

  async function mount() {
    let config;
    try {
      const response = await target.fetch(new URL(configPath, workspace), { credentials: 'omit' });
      if (!response.ok) return;
      ({ data: config } = await response.json());
    } catch {
      return;
    }
    if (!config?.storeOrigins.includes(location.origin)) return;

    const publicIds = new Set(config.publicIds);
    for (const container of document.querySelectorAll('[data-mt-trade-in-calculator]')) {
      const publicId = container.getAttribute('data-mt-trade-in-calculator');
      if (publicIds.has(publicId)) mountFrame(target, container, publicId, workspace, desktopLayoutStyles);
    }
    if (config.headerLinkUrl) mountHeader(target, config.headerLinkUrl, headerStyles);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else void mount();
}

export function tradeInStorefrontEmbedScript() {
  const config = JSON.stringify({
    configPath: tradeInStorefrontConfigPath,
    headerStyles: tradeInHeaderStyles,
    desktopLayoutStyles: tradeInDesktopLayoutStyles
  });
  return `(${installTradeInStorefront.toString()})(window,${config},${installTradeInHeader.toString()},${mountTradeInFrame.toString()});`;
}
