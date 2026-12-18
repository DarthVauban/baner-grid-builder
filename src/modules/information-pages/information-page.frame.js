import { drawRepairIcons } from './repair-icons.js';

function installFrame(target, drawIcons) {
  const { document } = target;
  const root = document.querySelector('[data-information-page]');
  if (!root) return;
  drawIcons(target);
  const { publicId, parentOrigin, acceptsApplications, preview } = root.dataset;
  const picker = root.querySelector('.service-picker');
  if (picker) {
    const radios = [...picker.querySelectorAll('input[name="repair-service"]')];
    const panels = [...picker.querySelectorAll('[data-service-detail]')];
    const select = picker.querySelector('select');
    picker.addEventListener('change', (event) => {
      const service = event.target.value;
      select.value = service;
      radios.find((radio) => radio.value === service).checked = true;
      for (const panel of panels) panel.hidden = panel.dataset.serviceDetail !== service;
    });
  }

  const notices = document.createElement('p');
  notices.className = 'application-message';
  notices.setAttribute('role', 'status');
  const embedded = parentOrigin && target.parent !== target;
  const services = root.querySelector('#services');
  const servicesLink = root.querySelector('.hero a[href="#services"]');
  if (services && servicesLink) {
    servicesLink.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      services.focus({ preventScroll: true });
      if (embedded) {
        const offset = services.getBoundingClientRect().top + target.scrollY;
        target.parent.postMessage({ type: 'mt-information-page:scroll-services', publicId, offset }, parentOrigin);
      } else {
        const behavior = target.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
        services.scrollIntoView({ block: 'start', behavior });
      }
    });
  }
  root.addEventListener('click', (event) => {
    const action = event.target.closest('[data-application-trigger]');
    if (!action) return;
    if (preview === 'true' || (!embedded && acceptsApplications === 'true')) {
      event.preventDefault();
      action.after(notices);
      notices.textContent = preview === 'true'
        ? 'У попередньому перегляді заявка не надсилається.'
        : 'Форма доступна на сторінці магазину.';
      return;
    }
    if (!embedded || acceptsApplications !== 'true') return;
    event.preventDefault();
    notices.textContent = '';
    action.after(notices);
    const service = action.closest('[data-service-detail]')?.dataset.serviceDetail || '';
    target.parent.postMessage({ type: 'mt-information-page:apply', publicId, service }, parentOrigin);
  });

  if (!embedded) return;
  target.addEventListener('message', (event) => {
    if (event.origin === parentOrigin && event.source === target.parent && event.data?.publicId === publicId
      && event.data.type === 'mt-information-page:error') {
      notices.textContent = 'Не вдалося відкрити форму. Спробуйте ще раз.';
    }
  });
  let previousHeight = 0;
  const report = () => {
    const height = Math.ceil(root.getBoundingClientRect().height);
    if (height === previousHeight) return;
    previousHeight = height;
    target.parent.postMessage({ type: 'mt-information-page:height', publicId, height }, parentOrigin);
  };
  new target.ResizeObserver(report).observe(root);
  report();
}

export function informationPageFrameScript() {
  return `(${installFrame.toString()})(window,${drawRepairIcons.toString()});`;
}
