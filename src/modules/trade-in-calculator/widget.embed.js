const desktopLayout = '.layout:has(> .layout-main > .layout-main-inner > section.page [data-mt-trade-in-calculator] > iframe[data-mt-trade-in-frame])';
export const tradeInDesktopLayoutStyles = `
${desktopLayout} > aside.layout-aside:has(nav.sideMenu) {
  display: none !important;
}
${desktopLayout}:has(> aside.layout-aside nav.sideMenu) > .layout-main > .layout-main-inner {
  padding-left: 0 !important;
}
`;

export function mountTradeInFrame(target, container, publicId, workspace, desktopLayoutStyles) {
  const { document } = target;
  if (container.querySelector('iframe[data-mt-trade-in-frame]')) return;
  const url = new URL('/api/public/trade-in-calculators/' + encodeURIComponent(publicId) + '/frame', workspace);
  const frame = document.createElement('iframe');
  frame.src = url.href;
  frame.title = 'Калькулятор Trade-in';
  frame.allow = 'clipboard-write';
  frame.setAttribute('data-mt-trade-in-frame', '');
  frame.style.cssText = 'display:block;width:100%;max-width:100%;height:720px;border:0';
  let viewportRequest = 0;
  let viewportTop = -1;
  let viewportHeight = -1;
  function reportViewport() {
    viewportRequest = 0;
    if (!frame.isConnected) return;
    const viewport = target.visualViewport;
    const top = Math.max(0, Math.round((viewport?.offsetTop ?? 0) - frame.getBoundingClientRect().top));
    const height = Math.round(viewport?.height ?? target.innerHeight);
    if (top === viewportTop && height === viewportHeight) return;
    viewportTop = top;
    viewportHeight = height;
    frame.contentWindow?.postMessage({ type: 'mt-trade-in:viewport', publicId, top, height }, url.origin);
  }
  function scheduleViewport() {
    if (!viewportRequest) viewportRequest = target.requestAnimationFrame(reportViewport);
  }
  function handleMessage(event) {
    const message = event.data;
    if (event.origin !== url.origin || event.source !== frame.contentWindow || message?.publicId !== publicId) return;
    if (message.type === 'mt-trade-in:height' && Number.isFinite(message.height)) {
      frame.style.height = Math.min(100000, Math.max(260, Math.ceil(message.height))) + 'px';
      scheduleViewport();
    }
    if (message.type === 'mt-trade-in:step') frame.scrollIntoView({ block: 'start' });
  }
  target.addEventListener('message', handleMessage);
  target.addEventListener('scroll', scheduleViewport, { passive: true, capture: true });
  target.addEventListener('resize', scheduleViewport, { passive: true });
  target.visualViewport?.addEventListener('scroll', scheduleViewport, { passive: true });
  target.visualViewport?.addEventListener('resize', scheduleViewport, { passive: true });
  frame.addEventListener('load', () => {
    frame.contentWindow?.postMessage({ type: 'mt-trade-in:init', publicId }, url.origin);
    viewportTop = -1;
    viewportHeight = -1;
    scheduleViewport();
  });
  container.appendChild(frame);
  if (!document.getElementById('mt-trade-in-desktop-layout') && container.closest('section.page')) {
    const style = document.createElement('style');
    style.id = 'mt-trade-in-desktop-layout';
    style.textContent = desktopLayoutStyles;
    document.head.appendChild(style);
  }
}

function installLegacyTradeInFrame(target, { publicId, storeOrigins, desktopLayoutStyles }, mountFrame) {
  const { document, location } = target;
  const script = document.currentScript;
  if (!script || !storeOrigins.includes(location.origin)) return;
  function mount() {
    const container = document.querySelector('[data-mt-trade-in-calculator="' + publicId + '"]');
    if (container) mountFrame(target, container, publicId, script.src, desktopLayoutStyles);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
}

export function tradeInCalculatorEmbed(publicId, storeOrigins) {
  const config = JSON.stringify({ publicId, storeOrigins, desktopLayoutStyles: tradeInDesktopLayoutStyles });
  return `(${installLegacyTradeInFrame.toString()})(window,${config},${mountTradeInFrame.toString()});`;
}
