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
    if (event.source !== window.parent || event.origin === 'null'
      || event.data?.type !== 'mt-trade-in:init' || event.data.publicId !== publicId) return;
    if (parentOrigin && parentOrigin !== event.origin) return;
    parentOrigin = event.origin;
    lastHeight = 0;
    reportHeight();
  });
  new ResizeObserver(reportHeight).observe(root);

  return () => {
    if (parentOrigin) window.parent.postMessage({ type: 'mt-trade-in:step', publicId }, parentOrigin);
  };
}
