export function connectCalculatorFrame(root: HTMLElement, publicId: string) {
  let parentOrigin = '';
  let lastHeight = 0;

  function reportHeight() {
    const height = Math.ceil(root.getBoundingClientRect().height);
    if (!parentOrigin || !height || height === lastHeight) return;
    lastHeight = height;
    window.parent.postMessage({ type: 'mt-trade-in:height', publicId, height }, parentOrigin);
  }

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (event.source !== window.parent || event.origin === 'null' || message?.publicId !== publicId) return;
    if (parentOrigin && parentOrigin !== event.origin) return;
    if (message.type === 'mt-trade-in:init') {
      parentOrigin = event.origin;
      lastHeight = 0;
      reportHeight();
    }
    if (parentOrigin && message.type === 'mt-trade-in:viewport'
      && Number.isFinite(message.top) && Number.isFinite(message.height) && message.top >= 0 && message.height > 0) {
      root.style.setProperty('--tic-viewport-top', `${message.top}px`);
      root.style.setProperty('--tic-viewport-height', `${message.height}px`);
    }
  });
  new ResizeObserver(reportHeight).observe(root);

  return () => {
    if (parentOrigin) window.parent.postMessage({ type: 'mt-trade-in:step', publicId }, parentOrigin);
  };
}
