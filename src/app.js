import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import authRoutes from './modules/auth/auth.routes.js';
import smartSearchSsoRoutes from './modules/search/smart-search-sso.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';
import gridRoutes from './modules/grids/grid.routes.js';
import publicGridRoutes from './modules/grids/grid.public.routes.js';
import bannerRoutes from './modules/banners/banner.routes.js';
import taskRoutes from './modules/tasks/task.routes.js';
import notificationRoutes from './modules/notifications/notification.routes.js';
import userRoutes from './modules/users/user.routes.js';
import publicationRoutes from './modules/publications/publication.routes.js';
import chatRoutes from './modules/chat/chat.routes.js';
import applicationRoutes from './modules/applications/application.routes.js';
import { informationPageAdminRoutes, informationPagePublicRoutes } from './modules/information-pages/information-page.routes.js';
import formRoutes from './modules/applications/form.routes.js';
import publicApplicationRoutes from './modules/applications/public.routes.js';
import formCampaignRoutes from './modules/applications/form-campaign.routes.js';
import publicFormCampaignRoutes from './modules/applications/form-campaign.public.routes.js';
import catalogRoutes from './modules/catalog/catalog.routes.js';
import photoParserRoutes from './modules/catalog/photo-parser.routes.js';
import storefrontRoutes from './modules/catalog/storefront.routes.js';
import tradeInRoutes, { publicTradeInRoutes, redirectTradeInPage } from './modules/trade-in/trade-in.routes.js';
import { publicTradeInCalculatorRoutes, tradeInCalculatorAdminRoutes, tradeInCalculatorPreviewPage } from './modules/trade-in-calculator/calculator.routes.js';
import storeMapRoutes, { publicStoreMapRoutes } from './modules/store-map/store-map.routes.js';
import storeMapRegistrationRoutes, { publicStoreMapRegistrationRoutes } from './modules/store-map/registration.routes.js';
import mediaRoutes from './modules/media/media.routes.js';
import facebookPublicationRoutes from './modules/facebook-publications/facebook-publication.routes.js';
import mobileRoutes from './modules/mobile/mobile.routes.js';
import horoshopIntegrationRoutes from './modules/search/horoshop/horoshop.routes.js';
import horoshopCatalogRoutes from './modules/search/horoshop/catalog.routes.js';
import horoshopStickerRoutes from './modules/search/horoshop/sticker.routes.js';
import horoshopPopularityRoutes from './modules/search/horoshop/popularity.routes.js';
import horoshopSelectionRoutes from './modules/search/horoshop/selections.routes.js';
import horoshopParameterRoutes from './modules/search/horoshop/parameters.routes.js';
import horoshopFeedRoutes from './modules/search/horoshop/feeds.routes.js';
import horoshopProductFieldsRoutes from './modules/search/horoshop/product-fields.routes.js';
import horoshopAccessoryRoutes from './modules/search/horoshop/accessory.routes.js';
import horoshopPhotoRoutes from './modules/search/horoshop/photo.routes.js';
import horoshopPhotoDesktopRoutes from './modules/search/horoshop/photo-desktop.routes.js';
import horoshopPhotoMcpRoutes from './modules/search/horoshop/photo-mcp.routes.js';
import horoshopPhotoMcpOAuthRoutes, { photoMcpConsentRoutes } from './modules/search/horoshop/photo-mcp-oauth.routes.js';
import supportChatRoutes from './modules/support-chat/support-chat.routes.js';
import publicSupportChatRoutes from './modules/support-chat/support-chat.public.routes.js';
import { loadSupportSite } from './modules/support-chat/support-chat.service.js';
import popupBannerRoutes from './modules/popup-banners/popup-banner.routes.js';
import publicPopupBannerRoutes from './modules/popup-banners/popup-banner.public.routes.js';
import promoCodeRoutes from './modules/promo-codes/promo-code.routes.js';
import siteThemeRoutes from './modules/site-themes/site-theme.routes.js';
import publicSiteThemeRoutes from './modules/site-themes/site-theme.public.routes.js';
import productSelectionRoutes from './modules/product-selections/product-selection.routes.js';
import utmQrRoutes, { publicUtmQrApiRoutes, publicUtmQrRoutes } from './modules/utm-qr/utm-qr.routes.js';
import sellerPhotoRoutes, { publicSellerPhotoRoutes, sellerPhotoPage } from './modules/seller-photos/seller-photos.routes.js';
import publicProductSelectionRoutes from './modules/product-selections/product-selection.public.routes.js';
import { campaignRoutes, publicCampaignRoutes } from './modules/product-selections/campaign.routes.js';
import horoshopCatalogMenuRoutes from './modules/horoshop-catalog-menu/catalog-menu.routes.js';
import publicHoroshopCatalogMenuRoutes from './modules/horoshop-catalog-menu/catalog-menu.public.routes.js';
import horoshopCartThemeRoutes from './modules/horoshop-cart-theme/cart-theme.routes.js';
import publicHoroshopCartThemeRoutes from './modules/horoshop-cart-theme/cart-theme.public.routes.js';
import horoshopTitleLabelsRoutes from './modules/horoshop-title-labels/title-labels.routes.js';
import publicHoroshopTitleLabelsRoutes from './modules/horoshop-title-labels/title-labels.public.routes.js';
import horoshopCheckoutTelegramRoutes from './modules/horoshop-checkout-telegram/checkout-telegram.routes.js';
import publicHoroshopCheckoutTelegramRoutes from './modules/horoshop-checkout-telegram/checkout-telegram.public.routes.js';
import publicHoroshopWidgetRoutes from './modules/horoshop-widgets/widget.public.routes.js';
import horoshopWidgetReleaseRoutes from './modules/horoshop-widgets/widget-release.routes.js';
import { catalogMediaDir } from './modules/catalog/catalog.media.js';
import { catalogToolId, loadPreviewProduct, loadPublicProduct } from './modules/catalog/catalog.service.js';
import {
  isAllowedStandaloneStorefrontRequest,
  isStandaloneStorefrontRequest,
  resolveStandaloneStorefrontOrigin,
  standaloneStorefrontProductPath
} from './modules/catalog/storefront.domain.js';
import { injectStorefrontProductSeo } from './modules/catalog/storefront.seo.js';
import {
  isAllowedStandaloneTradeInRequest,
  isStandaloneTradeInRequest,
  resolveStandaloneTradeInOrigin
} from './modules/trade-in/trade-in.domain.js';
import { loadTradeInRouting, tradeInToolId } from './modules/trade-in/trade-in.service.js';
import { env } from './config/env.js';
import { query } from './db/pool.js';
import { asyncHandler } from './lib/async-handler.js';
import { mobileTrendFrameOrigins, widgetFrameAncestors } from './lib/widget-frame-origins.js';
import { requireAuth } from './middleware/auth.js';
import { requireToolAccess } from './modules/access/access.service.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { getMaintenanceReason } from './modules/backups/maintenance.service.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const webDistDir = path.resolve(currentDir, '../dist/web');
const webIndex = path.join(webDistDir, 'index.html');
const storefrontIndex = path.join(webDistDir, 'storefront.html');
const tradeInIndex = path.join(webDistDir, 'trade-in.html');
const tradeInCalculatorIndex = path.join(webDistDir, 'trade-in-calculator.html');
const storeMapIndex = path.join(webDistDir, 'store-map.html');
const storeMapRegistrationIndex = path.join(webDistDir, 'store-map-registration.html');
const supportChatIndex = path.join(webDistDir, 'support-chat.html');
export const storeMapWidgetContentSecurityPolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://tiles.openfreemap.org; worker-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'";
const supportChatWidgetContentSecurityPolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'";
const widgetFrameOptions = { allowLocalHttp: !env.isProduction };
const storeMapFrameAncestors = widgetFrameAncestors(
  env.STORE_MAP_FRAME_ORIGINS?.split(',') ?? mobileTrendFrameOrigins,
  widgetFrameOptions
);
export function isStoreMapWorkerAsset(requestPath) {
  return /^\/web-assets\/maplibre-gl-worker-[A-Za-z0-9_-]+\.js$/u.test(requestPath);
}
const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-MT-Build-Sha', env.APP_BUILD_SHA);
  next();
});
app.use((req, res, next) => {
  if (!getMaintenanceReason() || req.path === '/api/health') return next();
  return res.status(503).json({
    error: {
      code: 'MAINTENANCE_MODE',
      message: 'Робочий простір тимчасово недоступний під час відновлення резервної копії.'
    }
  });
});

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      // CodeMirror builds its scoped base theme and syntax highlighting in a
      // runtime <style> element. Keep scripts restricted to self, but allow
      // the editor (and the app's existing React style attributes) to render.
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'https:', 'http:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  },
  hsts: false,
  crossOriginOpenerPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

async function loadSavedStorefrontOrigin() {
  const result = await query(
    `SELECT public_origin
     FROM used_smartphone_storefront_settings
     WHERE id = TRUE`
  );
  return result.rows[0]?.public_origin || '';
}

async function loadSavedTradeInOrigin() {
  const routing = await loadTradeInRouting();
  return routing.redirectUrl ? routing.redirectOrigin : routing.publicOrigin;
}

app.use(asyncHandler(async (req, res, next) => {
  const [storefrontOrigin, tradeInOrigin] = await Promise.all([
    resolveStandaloneStorefrontOrigin(loadSavedStorefrontOrigin, env.STOREFRONT_ORIGIN),
    resolveStandaloneTradeInOrigin(loadSavedTradeInOrigin, env.TRADE_IN_ORIGIN)
  ]);
  req.isStandaloneStorefront = isStandaloneStorefrontRequest(req, storefrontOrigin);
  req.isStandaloneTradeIn = !req.isStandaloneStorefront && isStandaloneTradeInRequest(req, tradeInOrigin);
  if (req.isStandaloneStorefront && isAllowedStandaloneStorefrontRequest(req)) return next();
  if (req.isStandaloneTradeIn && isAllowedStandaloneTradeInRequest(req)) return next();
  if (!req.isStandaloneStorefront && !req.isStandaloneTradeIn) return next();
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Ресурс не знайдено.' } });
  }
  return res.status(404).type('text').send('Not found');
}));

// Isolated server-to-server transport: no credentialed CORS or global JSON parser.
app.use('/api/integrations/smart-search', cookieParser(), smartSearchSsoRoutes);
app.use(horoshopPhotoMcpOAuthRoutes);
app.use('/q', publicUtmQrRoutes);

if (env.APP_ORIGIN) {
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/public/application-forms')) return next();
    if (req.path.startsWith('/api/public/application-form-campaigns')) return next();
    if (req.path.startsWith('/api/public/trade-in/') || req.path.startsWith('/api/public/trade-in-calculators/')) return next();
    if (req.path.startsWith('/api/public/store-map')) return next();
    if (req.path.startsWith('/api/public/banner-grids')) return next();
    if (req.path.startsWith('/api/public/support-chat')) return next();
    if (req.path.startsWith('/api/public/popup-banners')) return next();
    if (req.path.startsWith('/api/public/site-themes')) return next();
    if (req.path.startsWith('/api/public/product-selections')) return next();
    if (req.path.startsWith('/api/public/thematic-campaigns')) return next();
    if (req.path.startsWith('/api/public/horoshop-catalog-menu')) return next();
    if (req.path.startsWith('/api/public/horoshop-cart-theme')) return next();
    if (req.path.startsWith('/api/public/horoshop-checkout-telegram')) return next();
    if (req.path.startsWith('/api/public/horoshop-widgets')) return next();
    if (req.path.startsWith('/api/public/utm-qr')) return next();
    if (req.path.startsWith('/api/storefront')) return next();
    return cors({ origin: env.APP_ORIGIN, credentials: true })(req, res, next);
  });
}

const publicEmbedCors = cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
});

app.use('/mcp', horoshopPhotoMcpRoutes);
app.use(express.json({ limit: '25mb' }));
app.use(cookieParser());
app.use('/api/mcp/authorization', photoMcpConsentRoutes);

const rateLimitedAuthPaths = new Set([
  '/api/auth/register',
  '/api/auth/register/verify',
  '/api/auth/login',
  '/api/auth/login/2fa',
  '/api/auth/login/passkey/options',
  '/api/auth/login/passkey/verify'
]);

const authAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method !== 'POST'
    || !rateLimitedAuthPaths.has(String(req.originalUrl || '').split('?')[0]),
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Забагато спроб. Повторіть пізніше.' } }
});

app.get('/api/health', asyncHandler(async (req, res) => {
  await query('SELECT 1');
  res.json({ data: { status: 'ok', buildSha: env.APP_BUILD_SHA } });
}));
app.use('/api/auth', authAttemptLimiter, authRoutes);
app.use('/api/admin/integrations/horoshop', horoshopIntegrationRoutes);
app.use('/api/search/horoshop/stickers', horoshopStickerRoutes);
app.use('/api/search/horoshop/popularity', horoshopPopularityRoutes);
app.use('/api/search/horoshop/selections', horoshopSelectionRoutes);
app.use('/api/search/horoshop/parameters', horoshopParameterRoutes);
app.use('/api/search/horoshop/feeds', horoshopFeedRoutes);
app.use('/api/search/horoshop/product-fields', horoshopProductFieldsRoutes);
app.use('/api/search/horoshop/photos', horoshopPhotoRoutes);
app.use('/api/search/horoshop', horoshopCatalogRoutes);
app.use('/api/search/horoshop/accessories', horoshopAccessoryRoutes);
app.use('/api/desktop/photo-parser', horoshopPhotoDesktopRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/grids', gridRoutes);
app.use('/api/banners', bannerRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/publications', publicationRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/support-chat', supportChatRoutes);
app.use('/api/popup-banners', popupBannerRoutes);
app.use('/api/promo-codes', promoCodeRoutes);
app.use('/api/site-themes', siteThemeRoutes);
app.use('/api/product-selections', productSelectionRoutes);
app.use('/api/utm-qr', utmQrRoutes);
app.use('/api/seller-photos', sellerPhotoRoutes);
app.use('/api/public/seller-photos', publicSellerPhotoRoutes);
app.use('/api/thematic-campaigns', campaignRoutes);
app.use('/api/horoshop-catalog-menu', horoshopCatalogMenuRoutes);
app.use('/api/horoshop-cart-theme', horoshopCartThemeRoutes);
app.use('/api/horoshop-title-labels', horoshopTitleLabelsRoutes);
app.use('/api/horoshop-checkout-telegram', horoshopCheckoutTelegramRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/users', userRoutes);
app.use('/api/applications', applicationRoutes);
app.use('/api/information-pages', informationPageAdminRoutes);
app.use('/api/forms', formRoutes);
app.use('/api/form-campaigns', formCampaignRoutes);
app.use('/api/catalog/photo-parser', photoParserRoutes);
app.use('/api/catalog', catalogRoutes);
app.use('/api/trade-in', tradeInRoutes);
app.use('/api/trade-in-calculators', tradeInCalculatorAdminRoutes);
app.use('/api/store-map/registration', storeMapRegistrationRoutes);
app.use('/api/store-map', storeMapRoutes);
app.use('/api/facebook-publications', facebookPublicationRoutes);
app.use('/api/mobile', mobileRoutes);
app.use('/api/storefront', publicEmbedCors, storefrontRoutes);
app.use('/api/public/application-forms', publicEmbedCors, publicApplicationRoutes);
app.use('/api/public/information-pages', publicEmbedCors, informationPagePublicRoutes);
app.use('/api/public/application-form-campaigns', publicEmbedCors, publicFormCampaignRoutes);
app.use('/api/public/trade-in', publicEmbedCors, publicTradeInRoutes);
app.use('/api/public/trade-in-calculators', publicEmbedCors, publicTradeInCalculatorRoutes(sendTradeInCalculatorFrame));
app.use('/api/public/store-map/registration', publicStoreMapRegistrationRoutes);
app.use('/api/public/store-map', publicEmbedCors, publicStoreMapRoutes);
app.use('/api/public/banner-grids', publicEmbedCors, publicGridRoutes);
app.use('/api/public/support-chat', publicEmbedCors, publicSupportChatRoutes);
app.use('/api/public/popup-banners', publicEmbedCors, publicPopupBannerRoutes);
app.use('/api/public/site-themes', publicEmbedCors, publicSiteThemeRoutes);
app.use('/api/public/product-selections', publicEmbedCors, publicProductSelectionRoutes);
app.use('/api/public/thematic-campaigns', publicEmbedCors, publicCampaignRoutes);
app.use('/api/public/horoshop-catalog-menu', publicEmbedCors, publicHoroshopCatalogMenuRoutes);
app.use('/api/public/horoshop-cart-theme', publicEmbedCors, publicHoroshopCartThemeRoutes);
app.use('/api/public/horoshop-title-labels', publicEmbedCors, publicHoroshopTitleLabelsRoutes);
app.use('/api/public/horoshop-checkout-telegram', publicEmbedCors, publicHoroshopCheckoutTelegramRoutes);
app.use('/api/horoshop-widgets', horoshopWidgetReleaseRoutes);
app.use('/api/public/horoshop-widgets', publicEmbedCors, publicHoroshopWidgetRoutes);
app.use('/api/public/utm-qr', publicEmbedCors, publicUtmQrApiRoutes);
app.use('/api', notFoundHandler);

app.use('/media/catalog', express.static(catalogMediaDir, {
  index: false,
  immutable: true,
  maxAge: env.isProduction ? '30d' : 0
}));
app.use('/media/catalog', (req, res) => {
  res.status(404).json({ error: { code: 'MEDIA_NOT_FOUND', message: 'Зображення не знайдено.' } });
});
app.use((req, res, next) => {
  if (isStoreMapWorkerAsset(req.path)) {
    // The worker fetches vector tiles, glyphs and sprites itself, so its own
    // response CSP must permit the same provider as the widget document.
    res.setHeader('Content-Security-Policy', storeMapWidgetContentSecurityPolicy);
  }
  next();
});
app.get(['/', '/trade-in', '/trade-in.html'], redirectTradeInPage);
app.use(express.static(webDistDir, { index: false, maxAge: env.isProduction ? '1h' : 0 }));

function sendBuiltHtml(res, file, label) {
  if (!existsSync(file)) {
    return res.status(503).send(`${label} is not built. Run npm run build first.`);
  }
  return res.sendFile(file);
}

function requestOrigin(req) {
  const forwardedHost = String(req.get('x-forwarded-host') || '').split(',')[0].trim();
  const forwardedProto = String(req.get('x-forwarded-proto') || req.protocol).split(',')[0].trim();
  const host = forwardedHost || req.get('host');
  if (!host) return '';
  try {
    return new URL(`${forwardedProto}://${host}`).origin;
  } catch {
    return '';
  }
}

async function sendStorefrontProductHtml(req, res, { preview = false } = {}) {
  if (!existsSync(storefrontIndex)) {
    return res.status(503).send('Storefront is not built. Run npm run build first.');
  }
  const product = preview
    ? await loadPreviewProduct(req.params.slug)
    : await loadPublicProduct(req.params.slug);
  if (!product) return sendBuiltHtml(res, storefrontIndex, preview ? 'Storefront preview' : 'Storefront');
  const seoProduct = req.isStandaloneStorefront
    ? { ...product, publicPath: standaloneStorefrontProductPath(product.slug) }
    : product;
  const html = await readFile(storefrontIndex, 'utf8');
  res.setHeader('Cache-Control', preview ? 'no-store' : 'no-cache');
  return res.type('html').send(injectStorefrontProductSeo(html, seoProduct, {
    origin: requestOrigin(req),
    preview
  }));
}

app.get('/catalog/preview/storefront/smartphones/:slug', requireAuth, requireToolAccess(catalogToolId), asyncHandler(async (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  await sendStorefrontProductHtml(req, res, { preview: true });
}));

app.get(/^\/catalog\/preview\/storefront(?:\/.*)?$/, requireAuth, requireToolAccess(catalogToolId), (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
  return sendBuiltHtml(res, storefrontIndex, 'Storefront preview');
});

app.get('/trade-in/preview', requireAuth, requireToolAccess(tradeInToolId), (req, res) => {
  return res.redirect(308, '/trade-in/preview/storefront');
});

app.get(/^\/trade-in\/preview\/storefront(?:\/.*)?$/, requireAuth, requireToolAccess(tradeInToolId), (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
  return sendBuiltHtml(res, tradeInIndex, 'Trade-in preview');
});

function sendTradeInCalculatorFrame(res, origins = []) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'strict-origin');
  if (origins.length) {
    res.removeHeader('X-Frame-Options');
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self'", "connect-src 'self'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:", "object-src 'none'", "base-uri 'self'", widgetFrameAncestors(origins)
    ].join('; '));
  }
  return sendBuiltHtml(res, tradeInCalculatorIndex, 'Trade-in calculator');
}

app.get('/trade-in-calculator/preview/:id', ...tradeInCalculatorPreviewPage(sendTradeInCalculatorFrame));

app.get('/smartphones/:slug', asyncHandler(async (req, res, next) => {
  if (!req.isStandaloneStorefront) return next();
  await sendStorefrontProductHtml(req, res);
}));

app.get('/', (req, res, next) => {
  if (req.isStandaloneStorefront) return sendBuiltHtml(res, storefrontIndex, 'Storefront');
  if (req.isStandaloneTradeIn) return sendBuiltHtml(res, tradeInIndex, 'Trade-in');
  return next();
});

app.get('/storefront', (req, res, next) => {
  if (!req.isStandaloneStorefront) return next();
  return res.redirect(308, '/');
});

app.get('/storefront/smartphones/:slug', (req, res, next) => {
  if (!req.isStandaloneStorefront) return next();
  return res.redirect(308, standaloneStorefrontProductPath(req.params.slug));
});

app.get('/storefront/smartphones/:slug', asyncHandler(async (req, res) => {
  await sendStorefrontProductHtml(req, res);
}));

app.get(/^\/storefront(?:\/.*)?$/, (req, res) => sendBuiltHtml(res, storefrontIndex, 'Storefront'));

app.get('/trade-in', (req, res, next) => {
  if (!req.isStandaloneTradeIn) return next();
  return res.redirect(308, '/');
});

function sendStoreMapRegistrationHtml(req, res) {
  res.setHeader('Content-Security-Policy', `${storeMapWidgetContentSecurityPolicy}; frame-ancestors 'self'`);
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(self)');
  res.setHeader('Cache-Control', 'no-store');
  return sendBuiltHtml(res, storeMapRegistrationIndex, 'Store map registration');
}

app.get('/store-map/register', sendStoreMapRegistrationHtml);
app.get('/store-map/location-preview', requireAuth, requireToolAccess('store_map'), sendStoreMapRegistrationHtml);

app.get('/store-map/widget', (req, res) => {
  res.removeHeader('X-Frame-Options');
  res.setHeader(
    'Content-Security-Policy',
    `${storeMapWidgetContentSecurityPolicy}; ${storeMapFrameAncestors}`
  );
  res.setHeader('Permissions-Policy', 'geolocation=()');
  res.setHeader('Cache-Control', 'no-cache');
  return sendBuiltHtml(res, storeMapIndex, 'Store map widget');
});

app.get('/support-chat/widget', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.query.site !== undefined && typeof req.query.site !== 'string') return res.sendStatus(404);
  const site = await loadSupportSite(req.query.site);
  const configured = Array.isArray(site.allowed_origins) ? site.allowed_origins : [];
  const origins = !site.enabled ? [] : configured.length ? configured : mobileTrendFrameOrigins;
  res.removeHeader('X-Frame-Options');
  res.setHeader(
    'Content-Security-Policy',
    `${supportChatWidgetContentSecurityPolicy}; ${widgetFrameAncestors(origins, widgetFrameOptions)}`
  );
  return sendBuiltHtml(res, supportChatIndex, 'Support chat widget');
}));

app.get('/seller-photos', (_req, res, next) => {
  res.set({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
    'Permissions-Policy': 'camera=(self), microphone=()',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
  });
  next();
}, sellerPhotoPage, (_req, res) => sendBuiltHtml(res, path.join(webDistDir, 'seller-photos.html'), 'Seller photos'));

app.get('/mcp-connect/:id', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  return sendBuiltHtml(res, webIndex, 'Web application');
});

app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  return sendBuiltHtml(res, webIndex, 'Web application');
});

app.use(errorHandler);

export default app;
