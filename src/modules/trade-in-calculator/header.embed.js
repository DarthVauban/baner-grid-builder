const headerStyles = `
.mt-trade-in-header-button {
  display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 6px;
  min-height: 36px; padding: 0 11px; border-radius: 9px;
  background: #fbdd13; color: #000000; font-size: 13px; font-weight: 700;
  line-height: 1; white-space: nowrap; text-decoration: none;
  transition: background-color 160ms ease, color 160ms ease;
}
.mt-trade-in-header-button:hover {
  background: #000000; color: #fbdd13; text-decoration: none;
}
.mt-trade-in-header-button:focus-visible {
  outline: 2px solid #000000; outline-offset: 2px;
}
.mt-trade-in-header-button__icon { font-family: system-ui, sans-serif; font-size: 18px; }
.header__top .site-menu__link.mt-trade-in-header-nav {
  color: #fbdd13; font-weight: 700; text-decoration: underline; text-underline-offset: 3px;
}
.header__top .site-menu__link.mt-trade-in-header-nav:focus-visible {
  outline: 2px solid #fbdd13; outline-offset: 2px;
}
.mt-trade-in-header-section { display: flex; flex: none; align-items: center; }
#header .mt-trade-in-header-button {
  min-width: 36px; min-height: 44px; align-self: center; padding: 0;
  background: transparent; color: #000000;
}
#header .mt-trade-in-header-button__icon {
  display: grid; place-items: center; width: 28px; height: 28px;
  border-radius: 8px; background: #fbdd13;
}
#header .mt-trade-in-header-button:hover .mt-trade-in-header-button__icon {
  background: #000000; color: #fbdd13;
}
#header .mt-trade-in-header-button__label { display: none; }
#menu .main-nav__link.mt-trade-in-header-nav {
  color: #000000; font-weight: 700; box-shadow: inset 4px 0 #fbdd13;
}
@media (max-width: 1100px) {
  .mt-trade-in-header-button__label { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .mt-trade-in-header-button { transition: none; }
}
`;

function installTradeInHeader({ document, location }, { destination, storeOrigins, css }) {
  if (!storeOrigins.includes(location.origin)) return;
  const url = new URL(destination, location.origin);
  if (!['https:', 'http:'].includes(url.protocol)) return;

  function searchButton() {
    const link = document.createElement('a');
    link.className = 'mt-trade-in-header-button';
    link.href = url.href;
    link.setAttribute('aria-label', 'Trade-in');
    const icon = document.createElement('span');
    icon.className = 'mt-trade-in-header-button__icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '⇄';
    const label = document.createElement('span');
    label.className = 'mt-trade-in-header-button__label';
    label.textContent = 'Trade-in';
    link.append(icon, label);
    return link;
  }

  function menuLink(menu, itemTag, itemClass, linkClass) {
    if (!menu) return;
    let link = Array.from(menu.querySelectorAll('a.' + linkClass)).find((anchor) =>
      anchor.classList.contains('mt-trade-in-header-nav')
      || /^(?:trade[\s\p{Pd}]*in|трейд[\s\p{Pd}]*ін)$/iu.test(anchor.textContent.trim())
    );
    if (!link) {
      const item = document.createElement(itemTag);
      item.className = itemClass;
      link = document.createElement('a');
      link.className = linkClass;
      item.append(link);
      menu.prepend(item);
    }
    link.classList.add('mt-trade-in-header-nav');
    link.href = url.href;
    link.textContent = 'Trade-in';
  }

  function mount() {
    if (document.getElementById('mt-trade-in-header-style')) return;
    const desktopSearch = document.querySelector('header.header .header__layout--middle .header__section--search');
    const desktopMenu = document.querySelector('header.header .header__top nav.site-menu.j-site-menu');
    const mobileSearch = document.querySelector('header#header > .header__right > .search');
    const mobileMenu = document.querySelector('#menu #start .menu__section:not(.j-catalog-nav) > ul.main-nav');
    if (!desktopSearch && !desktopMenu && !mobileSearch && !mobileMenu) return;

    const style = document.createElement('style');
    style.id = 'mt-trade-in-header-style';
    style.textContent = css;
    document.head.append(style);

    if (desktopSearch) {
      const section = document.createElement('div');
      section.className = 'header__section mt-trade-in-header-section';
      section.append(searchButton());
      desktopSearch.after(section);
    }
    menuLink(desktopMenu, 'span', 'site-menu__item', 'site-menu__link');

    // Keep the mobile search and its results as adjacent siblings.
    mobileSearch?.before(searchButton());
    menuLink(mobileMenu, 'li', 'main-nav__item', 'main-nav__link');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
}

export function tradeInHeaderScript(destination, storeOrigins) {
  const config = JSON.stringify({ destination, storeOrigins, css: headerStyles }).replaceAll('<', '\\u003c');
  return `(${installTradeInHeader.toString()})(window,${config});`;
}
