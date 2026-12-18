import { horoshopDesktopTextPageLayoutStyles } from '../../lib/horoshop-text-page-layout.js';

const base = '/api/public/information-pages';
const desktopLayoutStyles = horoshopDesktopTextPageLayoutStyles('iframe[data-mt-information-page-repair]');
export const informationPagesEmbedPath = `${base}/storefront.js?v=2`;

export function installInformationPages(target, apiBase, repairDesktopStyles) {
  const { document, location } = target;
  const script = document.currentScript;
  if (!script) return;
  const workspace = new URL(script.src).origin;
  let formLoader;

  function loadForm() {
    if (target.MTApplicationForms) return Promise.resolve();
    formLoader ||= new Promise((resolve, reject) => {
      const loader = document.createElement('script');
      loader.src = new URL('/api/public/application-forms/loader.js', workspace).href;
      loader.dataset.mtApplicationLoader = 'true';
      loader.onload = resolve;
      loader.onerror = () => { loader.remove(); reject(new Error('FORM_LOADER_UNAVAILABLE')); };
      document.head.appendChild(loader);
    }).catch((error) => { formLoader = null; throw error; });
    return formLoader;
  }

  async function mount() {
    const desktop = document.querySelector('.layout > .layout-main > .layout-main-inner > section.page');
    const mobile = document.querySelector('main.main > section.blog > .blog__inner');
    const host = desktop || mobile;
    if (!host || host.querySelector('iframe[data-mt-information-page]')) return;

    let page;
    try {
      const config = new URL(`${apiBase}/placement`, workspace);
      config.searchParams.set('pathname', location.pathname);
      const response = await target.fetch(config, { credentials: 'omit' });
      if (!response.ok) return;
      ({ data: page } = await response.json());
    } catch {
      return;
    }
    if (!page?.storeOrigins.includes(location.origin) || host.querySelector('iframe[data-mt-information-page]')) return;

    let content = host;
    if (desktop) {
      content = desktop.querySelector(':scope > .page-content');
      if (!content) {
        content = document.createElement('div');
        content.className = 'page-content';
        desktop.appendChild(content);
      }
    }
    let container = content.querySelector(desktop ? ':scope > .article-text' : ':scope > .text');
    if (!container) {
      container = document.createElement('div');
      container.className = desktop ? 'article-text __fullWidth text' : 'text';
      content.appendChild(container);
    }

    const frameUrl = new URL(`${apiBase}/${encodeURIComponent(page.publicId)}/frame`, workspace);
    frameUrl.searchParams.set('parentOrigin', location.origin);
    const frame = document.createElement('iframe');
    frame.title = page.name;
    frame.dataset.mtInformationPage = page.publicId;
    frame.src = frameUrl.href;
    frame.style.cssText = 'display:block;width:100%;max-width:100%;height:640px;border:0';
    if (desktop && page.template === 'repair') {
      frame.setAttribute('data-mt-information-page-repair', '');
      const style = document.createElement('style');
      style.textContent = repairDesktopStyles;
      document.head.appendChild(style);
    }
    let openingForm = false;

    target.addEventListener('message', async (event) => {
      const message = event.data;
      if (event.origin !== workspace || event.source !== frame.contentWindow || message?.publicId !== page.publicId) return;
      if (message.type === 'mt-information-page:height' && Number.isFinite(message.height)) {
        frame.style.height = `${Math.max(1, Math.min(100000, Math.ceil(message.height)))}px`;
      }
      if (message.type === 'mt-information-page:scroll-services' && page.template === 'repair'
        && Number.isFinite(message.offset) && message.offset >= 0 && message.offset <= frame.clientHeight) {
        const header = document.querySelector(desktop ? 'header.header' : 'header#header.header');
        const headerHeight = header && ['fixed', 'sticky'].includes(target.getComputedStyle(header).position)
          ? header.getBoundingClientRect().height : 0;
        const top = target.scrollY + frame.getBoundingClientRect().top + message.offset - headerHeight - 16;
        const behavior = target.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
        target.scrollTo({ top: Math.max(0, top), behavior });
        return;
      }
      if (message.type !== 'mt-information-page:apply' || !page.formPublicId || openingForm) return;
      openingForm = true;
      try {
        await loadForm();
        if (document.querySelector('.mtf-backdrop')) return;
        const service = typeof message.service === 'string' && /^[a-z-]{1,32}$/u.test(message.service) ? message.service : '';
        await target.MTApplicationForms.open({
          formId: page.formPublicId,
          initialSelectValues: service ? { service } : {},
          context: { sourceUrl: `${location.origin}${location.pathname}` }
        });
      } catch {
        frame.contentWindow?.postMessage({ type: 'mt-information-page:error', publicId: page.publicId }, workspace);
      } finally {
        openingForm = false;
      }
    });
    container.appendChild(frame);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else void mount();
}

export function informationPagesEmbedScript() {
  return `(${installInformationPages.toString()})(window,${JSON.stringify(base)},${JSON.stringify(desktopLayoutStyles)});`;
}
