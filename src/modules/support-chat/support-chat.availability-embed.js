export function installHoroshopAvailabilityButton(target, openChat, normalizePageUrl) {
  const { document, MutationObserver } = target;
  const desktop = {
    control: '.product__section--order .product-order__block--buy > a.j-widget-favorites-add[data-skin="waiting_list"]',
    product: 'section.product[itemtype$="/Product"]',
    title: 'h1.product-title',
    buttonClass: 'btn'
  };
  const mobile = {
    control: '.product-card--main .product-card__notify > button.j-widget-favorites-add[data-skin="presence_notification-mobile"]',
    product: '.product.wrapper[itemtype$="/Product"]',
    offers: '.product-card--main',
    title: 'h1.heading[itemprop="name"]',
    buttonClass: 'btn btn--block'
  };

  let ready = false;
  let mounted = null;
  let scheduled = false;
  let observer;

  function readProduct(control, surface) {
    const product = control.closest(surface.product);
    const offers = surface.offers ? control.closest(surface.offers) : product;
    if (!product || !offers) return null;
    const availability = offers.querySelector('[itemprop="availability"]');
    const stock = availability?.getAttribute('href') || availability?.getAttribute('content') || '';
    if (!/(?:^|\/)OutOfStock$/iu.test(stock.trim())) return null;

    const url = normalizePageUrl(target.location.href);
    const title = product.querySelector(surface.title)?.textContent.trim()
      || document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim();
    if (!url || !title) return null;
    const sku = product.querySelector('[itemprop="sku"]');
    const article = (sku?.getAttribute('content') || sku?.textContent || '').trim();
    return { url, title: title.slice(0, 240), article: article.slice(0, 160) };
  }

  function unmount() {
    if (!mounted) return;
    const { control, button, display, priority } = mounted;
    button.remove();
    if (control.style.getPropertyValue('display') === 'none' && control.style.getPropertyPriority('display') === 'important') {
      control.style.setProperty('display', display, priority);
    }
    mounted = null;
  }

  function reconcile() {
    scheduled = false;
    if (mounted && (!mounted.button.isConnected || !mounted.control.isConnected)) unmount();
    if (!ready) return;
    for (const surface of [desktop, mobile]) {
      for (const control of document.querySelectorAll(surface.control)) {
        const visible = mounted?.control === control ? mounted.button : control;
        if (!visible.getClientRects().length || target.getComputedStyle(visible).visibility !== 'visible' || !readProduct(control, surface)) continue;
        if (mounted?.control === control) return;

        unmount();
        const button = document.createElement('button');
        button.type = 'button';
        button.className = surface.buttonClass;
        button.textContent = 'Запитати про наявність';
        button.addEventListener('click', () => {
          const product = readProduct(control, surface);
          if (ready && product) openChat(product);
          else reconcile();
        });
        control.insertAdjacentElement('afterend', button);
        mounted = { control, button, display: control.style.getPropertyValue('display'), priority: control.style.getPropertyPriority('display') };
        control.style.setProperty('display', 'none', 'important');
        return;
      }
    }
    unmount();
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    target.requestAnimationFrame(reconcile);
  }

  return (value) => {
    if (value === ready) return;
    ready = value;
    if (!ready) {
      observer?.disconnect();
      target.removeEventListener('resize', schedule);
      unmount();
      return;
    }
    observer = new MutationObserver(schedule);
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'hidden', 'href', 'content', 'data-skin', 'itemprop', 'itemtype'] });
    target.addEventListener('resize', schedule);
    reconcile();
  };
}
