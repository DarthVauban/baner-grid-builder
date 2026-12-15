const desktopLayout = '.layout:has(> .layout-main > .layout-main-inner > section.page [data-mt-trade-in-calculator] > iframe[data-mt-trade-in-frame])';
const desktopLayoutStyles = `
${desktopLayout} > aside.layout-aside:has(nav.sideMenu) {
  display: none !important;
}
${desktopLayout}:has(> aside.layout-aside nav.sideMenu) > .layout-main > .layout-main-inner {
  padding-left: 0 !important;
}
`;

export function tradeInCalculatorEmbed(publicId, storeOrigins) {
  return `(() => {
  const publicId = ${JSON.stringify(publicId)};
  const storeOrigins = ${JSON.stringify(storeOrigins)};
  const script = document.currentScript;
  if (!script || !storeOrigins.includes(window.location.origin)) return;
  function mount() {
    const container = document.querySelector('[data-mt-trade-in-calculator="' + publicId + '"]');
    if (!container || container.querySelector('iframe[data-mt-trade-in-frame]')) return;
    const url = new URL('/api/public/trade-in-calculators/' + publicId + '/frame', script.src);
    const frame = document.createElement('iframe');
    frame.src = url.href;
    frame.title = 'Калькулятор Trade-in';
    frame.allow = 'clipboard-write';
    frame.setAttribute('data-mt-trade-in-frame', '');
    frame.style.cssText = 'display:block;width:100%;max-width:100%;height:720px;border:0';
    function handleMessage(event) {
      const message = event.data;
      if (event.origin !== url.origin || event.source !== frame.contentWindow || message?.publicId !== publicId) return;
      if (message.type === 'mt-trade-in:height' && Number.isFinite(message.height)) {
        frame.style.height = Math.min(100000, Math.max(260, Math.ceil(message.height))) + 'px';
      }
      if (message.type === 'mt-trade-in:step') frame.scrollIntoView({ block: 'start' });
    }
    window.addEventListener('message', handleMessage);
    frame.addEventListener('load', () => {
      frame.contentWindow?.postMessage({ type: 'mt-trade-in:init', publicId }, url.origin);
    });
    container.appendChild(frame);
    if (!document.getElementById('mt-trade-in-desktop-layout') && container.closest('section.page')) {
      const style = document.createElement('style');
      style.id = 'mt-trade-in-desktop-layout';
      style.textContent = ${JSON.stringify(desktopLayoutStyles)};
      document.head.appendChild(style);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();`;
}
