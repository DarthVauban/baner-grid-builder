export const tradeInHeaderStyles = `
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
.mt-trade-in-header-button__icon, .mt-trade-in-header-nav__icon {
  display: inline-grid; flex: none; place-items: center;
}
.mt-trade-in-header-arrows { position: relative; display: block; width: 14px; height: 14px; }
.mt-trade-in-header-arrows::before, .mt-trade-in-header-arrows::after {
  content: ""; position: absolute; inset-inline: 0; height: 42%; background: currentColor;
  clip-path: polygon(0 39%, 70% 39%, 52% 13%, 64% 0, 100% 50%, 64% 100%, 52% 87%, 70% 61%, 0 61%);
}
.mt-trade-in-header-arrows::before { top: 3%; }
.mt-trade-in-header-arrows::after { bottom: 3%; transform: rotate(180deg); }
.mt-trade-in-header-nav__icon .mt-trade-in-header-arrows { width: 11px; height: 11px; }
.mt-trade-in-header-button__label, .mt-trade-in-header-nav__label {
  display: block; line-height: 1; text-box: trim-both cap alphabetic;
}
@supports not (text-box: trim-both cap alphabetic) {
  .mt-trade-in-header-button__label, .mt-trade-in-header-nav__label { transform: translateY(1px); }
}
:is(.header__top, #menu) :is(.mt-trade-in-header-nav-item, .mt-trade-in-header-nav) {
  /* Horoshop can dim the current page's menu item or its link. */
  opacity: 1 !important;
}
.header__top .site-menu__link.mt-trade-in-header-nav,
#menu .main-nav__link.mt-trade-in-header-nav { text-decoration: none; }
.mt-trade-in-header-nav__badge {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  box-sizing: border-box; min-height: 18px; padding: 2px 8px;
  border-radius: 999px; background: #fbdd13; color: #000000;
  box-shadow: inset 0 0 0 1px #fbdd13;
  font-weight: 700; white-space: nowrap; vertical-align: middle;
  transition: background-color 160ms ease, color 160ms ease;
}
.mt-trade-in-header-nav:hover .mt-trade-in-header-nav__badge {
  background: #000000; color: #fbdd13;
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
@media (max-width: 1100px) {
  .mt-trade-in-header-button__label { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .mt-trade-in-header-button, .mt-trade-in-header-nav__badge { transition: none; }
}
`;

export function installTradeInHeader({ document, location }, destination, css) {
  const url = new URL(destination, location.origin);
  if (!['https:', 'http:'].includes(url.protocol)) return;

  function exchangeIcon(className) {
    const icon = document.createElement('span');
    icon.className = className;
    icon.setAttribute('aria-hidden', 'true');
    const arrows = document.createElement('span');
    arrows.className = 'mt-trade-in-header-arrows';
    icon.append(arrows);
    return icon;
  }

  function searchButton() {
    const link = document.createElement('a');
    link.className = 'mt-trade-in-header-button';
    link.href = url.href;
    link.setAttribute('aria-label', 'Trade-in');
    const label = document.createElement('span');
    label.className = 'mt-trade-in-header-button__label';
    label.textContent = 'Trade-in';
    link.append(exchangeIcon('mt-trade-in-header-button__icon'), label);
    return link;
  }

  function menuLink(menu, itemTag, itemClass, linkClass) {
    if (!menu) return;
    let link = Array.from(menu.querySelectorAll('a.' + linkClass)).find((anchor) =>
      anchor.classList.contains('mt-trade-in-header-nav')
      || /^(?:trade[\s\p{Pd}]*in|трейд[\s\p{Pd}]*[іи]н)$/iu.test(anchor.textContent.trim())
    );
    const item = link?.closest('.' + itemClass) || document.createElement(itemTag);
    item.classList.add(itemClass, 'mt-trade-in-header-nav-item');
    if (!link) {
      link = document.createElement('a');
      link.className = linkClass;
    }
    link.classList.add('mt-trade-in-header-nav');
    link.href = url.href;
    const badge = document.createElement('span');
    badge.className = 'mt-trade-in-header-nav__badge';
    const label = document.createElement('span');
    label.className = 'mt-trade-in-header-nav__label';
    label.textContent = 'Trade-in';
    badge.append(exchangeIcon('mt-trade-in-header-nav__icon'), label);
    link.replaceChildren(badge);
    if (!item.contains(link)) item.append(link);
    if (menu.firstElementChild !== item) menu.prepend(item);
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
