import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cacheSavedTradeInOrigin,
  invalidateSavedTradeInOriginCache,
  isAllowedStandaloneTradeInRequest,
  isStandaloneTradeInRequest,
  normalizeTradeInOrigin,
  resolveStandaloneTradeInOrigin,
  tradeInHostFromOrigin
} from '../src/modules/trade-in/trade-in.domain.js';
import {
  defaultTradeInConfig,
  matchesTradeInCondition,
  normalizeTradeInConfig,
  normalizeTradeInHeaderUrl
} from '../src/modules/trade-in/trade-in.defaults.js';

function fakeRequest({ host = 'mt-panel.sbs', forwardedHost = '', method = 'GET', path = '/' } = {}) {
  return {
    method,
    path,
    get(name) {
      if (name === 'x-forwarded-host') return forwardedHost;
      if (name === 'host') return host;
      return '';
    }
  };
}

test('recognizes and normalizes the configured Trade-in hostname', () => {
  assert.equal(normalizeTradeInOrigin('https://TradeIn.Example.com/form/'), 'https://tradein.example.com');
  assert.equal(normalizeTradeInOrigin('javascript:alert(1)'), '');
  assert.equal(tradeInHostFromOrigin('https://tradein.example.com/form'), 'tradein.example.com');
  assert.equal(isStandaloneTradeInRequest(fakeRequest({ host: 'tradein.example.com:443' }), 'https://tradein.example.com'), true);
  assert.equal(isStandaloneTradeInRequest(fakeRequest({ forwardedHost: 'tradein.example.com, proxy.internal' }), 'https://tradein.example.com'), true);
  assert.equal(isStandaloneTradeInRequest(fakeRequest(), 'https://tradein.example.com'), false);
});

test('caches the saved Trade-in origin and supports an environment fallback', async () => {
  let loadCount = 0;
  invalidateSavedTradeInOriginCache();
  const loadOrigin = async () => {
    loadCount += 1;
    return 'https://saved-tradein.example.com/page';
  };
  assert.equal(await resolveStandaloneTradeInOrigin(loadOrigin), 'https://saved-tradein.example.com');
  assert.equal(await resolveStandaloneTradeInOrigin(loadOrigin), 'https://saved-tradein.example.com');
  assert.equal(loadCount, 1);
  cacheSavedTradeInOrigin('');
  assert.equal(await resolveStandaloneTradeInOrigin(async () => '', 'https://fallback.example.com'), 'https://fallback.example.com');
});

test('allows only Trade-in public resources on the standalone hostname', () => {
  for (const request of [
    { path: '/' },
    { path: '/trade-in' },
    { path: '/web-assets/trade-in.js' },
    { path: '/api/public/trade-in/settings' },
    { path: '/api/public/trade-in/applications', method: 'POST' },
    { path: '/api/public/trade-in/settings', method: 'OPTIONS' }
  ]) {
    assert.equal(isAllowedStandaloneTradeInRequest(fakeRequest(request)), true, `${request.method || 'GET'} ${request.path}`);
  }
  for (const request of [
    { path: '/login' },
    { path: '/trade-in/editor' },
    { path: '/api/trade-in/settings' },
    { path: '/api/public/trade-in-calculators/example/frame' },
    { path: '/api/auth/me' },
    { path: '/api/public/trade-in/settings', method: 'PATCH' }
  ]) {
    assert.equal(isAllowedStandaloneTradeInRequest(fakeRequest(request)), false, `${request.method || 'GET'} ${request.path}`);
  }
});

test('normalizes Trade-in configuration and evaluates conditional scenarios', () => {
  const config = normalizeTradeInConfig({
    ...defaultTradeInConfig,
    theme: { ...defaultTradeInConfig.theme, maxWidth: 99999 },
    form: defaultTradeInConfig.form
  });
  assert.equal(config.version, 6);
  assert.equal(config.theme.maxWidth, 1800);
  assert.ok(config.form.steps.length >= 5);
  assert.equal(matchesTradeInCondition({ fieldKey: 'category', operator: 'one_of', value: 'smartphone,apple' }, { category: 'apple' }), true);
  assert.equal(matchesTradeInCondition({ fieldKey: 'category', operator: 'equals', value: 'laptop' }, { category: 'apple' }), false);
});

test('preserves safe header destinations and defaults older Trade-in configs to local navigation', () => {
  const config = normalizeTradeInConfig({
    ...defaultTradeInConfig,
    header: {
      ...defaultTradeInConfig.header,
      logoLink: ' https://mobiletrend.com.ua/brand?from=trade-in ',
      storeButtonUrl: 'https://mobiletrend.com.ua/catalog/?category=phones'
    }
  });
  assert.equal(config.header.logoLink, 'https://mobiletrend.com.ua/brand?from=trade-in');
  assert.equal(config.header.storeButtonUrl, 'https://mobiletrend.com.ua/catalog/?category=phones');
  assert.equal(normalizeTradeInConfig({ ...defaultTradeInConfig, header: { visible: true } }).header.logoLink, '');
  assert.equal(normalizeTradeInConfig({ ...defaultTradeInConfig, header: { visible: true } }).header.storeButtonUrl, '');
  for (const unsafe of ['javascript:alert(1)', '//mobiletrend.com.ua', 'https://user:pass@mobiletrend.com.ua', 'https://mobiletrend.com.ua\n']) {
    assert.equal(normalizeTradeInHeaderUrl(unsafe), '');
  }
});

test('upgrades the legacy Trade-in palette to Mobile Trend brand colors', () => {
  const config = normalizeTradeInConfig({
    ...defaultTradeInConfig,
    theme: {
      ...defaultTradeInConfig.theme,
      textColor: '#172033',
      primaryColor: '#6d5dfc',
      primaryTextColor: '#ffffff',
      successColor: '#0f8a5f'
    }
  });

  assert.equal(config.theme.textColor, '#000000');
  assert.equal(config.theme.primaryColor, '#ffe101');
  assert.equal(config.theme.primaryTextColor, '#000000');
  assert.equal(config.theme.successColor, '#000000');
});

test('upgrades saved Trade-in page copy without changing form content or page settings', () => {
  const config = normalizeTradeInConfig({
    ...defaultTradeInConfig,
    version: 4,
    header: {
      ...defaultTradeInConfig.header,
      sticky: false,
      ctaLabel: 'Старий заклик'
    },
    hero: {
      ...defaultTradeInConfig.hero,
      visible: false,
      title: 'Старий заголовок'
    },
    footer: {
      ...defaultTradeInConfig.footer,
      phone: '+380991112233',
      description: 'Старий опис'
    },
    form: {
      ...defaultTradeInConfig.form,
      title: 'Моя покрокова форма',
      successText: 'Моє повідомлення після надсилання'
    }
  });

  assert.equal(config.version, 6);
  assert.equal(config.header.ctaLabel, 'Почати оцінку');
  assert.equal(config.header.sticky, false);
  assert.equal(config.hero.title, 'Ваша техніка ще має цінність');
  assert.equal(config.hero.visible, false);
  assert.equal(config.footer.description, defaultTradeInConfig.footer.description);
  assert.equal(config.footer.phone, '+380991112233');
  assert.equal(config.form.title, 'Моя покрокова форма');
  assert.equal(config.form.successText, 'Моє повідомлення після надсилання');
});

test('upgrades saved Trade-in typography to Garet body text and Unbounded headings without changing content', () => {
  const config = normalizeTradeInConfig({
    ...defaultTradeInConfig,
    version: 5,
    theme: { ...defaultTradeInConfig.theme, fontFamily: 'Inter' },
    hero: { ...defaultTradeInConfig.hero, title: 'Збережений заголовок' },
    form: { ...defaultTradeInConfig.form, title: 'Збережена форма' }
  });

  assert.equal(config.version, 6);
  assert.equal(config.theme.fontFamily, 'Garet');
  assert.equal(config.typography.hero.headingFontFamily, 'Unbounded');
  assert.equal(config.typography.hero.bodyFontFamily, 'Garet');
  assert.equal(config.hero.title, 'Збережений заголовок');
  assert.equal(config.form.title, 'Збережена форма');
});

test('normalizes section typography settings', () => {
  const config = normalizeTradeInConfig({
    ...defaultTradeInConfig,
    typography: {
      ...defaultTradeInConfig.typography,
      hero: {
        ...defaultTradeInConfig.typography.hero,
        headingFontFamily: 'Unknown',
        headingFontSize: 999,
        headingFontWeight: 50,
        bodyFontFamily: 'Roboto',
        bodyFontSize: 2,
        bodyFontWeight: 950
      }
    }
  });

  assert.equal(config.typography.hero.headingFontFamily, 'Unbounded');
  assert.equal(config.typography.hero.headingFontSize, 120);
  assert.equal(config.typography.hero.headingFontWeight, 100);
  assert.equal(config.typography.hero.bodyFontFamily, 'Roboto');
  assert.equal(config.typography.hero.bodyFontSize, 8);
  assert.equal(config.typography.hero.bodyFontWeight, 900);
});
