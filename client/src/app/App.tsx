import { lazy, Suspense } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { AppShell } from '../components/AppShell';
import { LoadingScreen } from '../components/LoadingScreen';
import { ServiceUnavailableScreen } from '../components/ServiceUnavailableScreen';
import { DashboardPage } from '../pages/DashboardPage';
import { LoginPage } from '../pages/LoginPage';
import { RegisterPage } from '../pages/RegisterPage';
import { TasksPage } from '../pages/TasksPage';
import { AdminUsersPage } from '../pages/AdminUsersPage';
import { AdminIntegrationsPage } from '../pages/AdminIntegrationsPage';
import { AdminBackupsPage } from '../pages/AdminBackupsPage';
import { BannerWorkspaceProvider } from '../workspace/BannerWorkspaceContext';
import { BannerBuilderPage } from '../pages/BannerBuilderPage';
import { ProductSelectionPage } from '../pages/ProductSelectionPage';
import { ToolsPage } from '../pages/ToolsPage';
import { ToolAccessRoute } from '../components/ToolAccessRoute';
import { BlogPublicationsPage } from '../pages/BlogPublicationsPage';
import { getSmartSearchReturnPath } from '../search/smart-search-auth';
import { getPhotoMcpReturnPath } from '../auth/photo-mcp-auth';
import { PhotoMcpConsentPage } from '../pages/PhotoMcpConsentPage';

const ThematicCampaignsPage = lazy(() => import('../pages/ThematicCampaignsPage'));
const TradeInCalculatorsPage = lazy(() => import('../pages/TradeInCalculatorsPage'));
const HoroshopParametersPage = lazy(() => import('../search/parameters/HoroshopParametersPage').then((module) => ({ default: module.HoroshopParametersPage })));
const HoroshopSelectionsPage = lazy(() => import('../search/selections/HoroshopSelectionsPage').then((module) => ({ default: module.HoroshopSelectionsPage })));
const HoroshopFeedsPage = lazy(() => import('../pages/HoroshopFeedsPage').then((module) => ({ default: module.HoroshopFeedsPage })));
const HoroshopProductFieldsPage = lazy(() => import('../search/product-fields/HoroshopProductFieldsPage').then((module) => ({ default: module.HoroshopProductFieldsPage })));
const HoroshopStickersPage = lazy(() => import('../pages/HoroshopStickersPage').then((module) => ({ default: module.HoroshopStickersPage })));
const HoroshopPopularityPage = lazy(() => import('../pages/HoroshopPopularityPage').then((module) => ({ default: module.HoroshopPopularityPage })));
const HoroshopWidgetsPage = lazy(() => import('../pages/HoroshopWidgetsPage').then((module) => ({ default: module.HoroshopWidgetsPage })));
const InformationPagesPage = lazy(() => import('../pages/InformationPagesPage'));
const SellerPhotosPage = lazy(() => import('../seller-photos/SellerPhotosPage'));
const UtmGeneratorPage = lazy(() => import('../pages/UtmGeneratorPage').then((module) => ({ default: module.UtmGeneratorPage })));
const SiteThemesPage = lazy(() => import('../pages/SiteThemesPage').then((module) => ({ default: module.SiteThemesPage })));

const ChatPage = lazy(() => import('../pages/ChatPage').then((module) => ({
  default: module.ChatPage
})));
const ApplicationsPage = lazy(() => import('../pages/ApplicationsPage').then((module) => ({
  default: module.ApplicationsPage
})));
const FormsBuilderPage = lazy(() => import('../pages/FormsBuilderPage').then((module) => ({
  default: module.FormsBuilderPage
})));
const FormButtonsPage = lazy(() => import('../pages/FormButtonsPage').then((module) => ({
  default: module.FormButtonsPage
})));
const UsedSmartphonesCatalogPage = lazy(() => import('../pages/UsedSmartphonesCatalogPage').then((module) => ({
  default: module.UsedSmartphonesCatalogPage
})));
const CatalogArchivePage = lazy(() => import('../pages/CatalogArchivePage').then((module) => ({
  default: module.CatalogArchivePage
})));
const CatalogCharacteristicsPage = lazy(() => import('../pages/CatalogCharacteristicsPage').then((module) => ({
  default: module.CatalogCharacteristicsPage
})));
const CatalogBrandsPage = lazy(() => import('../pages/CatalogBrandsPage').then((module) => ({
  default: module.CatalogBrandsPage
})));
const CatalogWorkspacePage = lazy(() => import('../pages/CatalogWorkspacePage').then((module) => ({
  default: module.CatalogWorkspacePage
})));
const CatalogStorefrontSettingsPage = lazy(() => import('../pages/CatalogStorefrontSettingsPage').then((module) => ({
  default: module.CatalogStorefrontSettingsPage
})));
const CatalogHeaderFooterSettingsPage = lazy(() => import('../pages/CatalogHeaderFooterSettingsPage').then((module) => ({
  default: module.CatalogHeaderFooterSettingsPage
})));
const CatalogProductCardSettingsPage = lazy(() => import('../pages/CatalogProductCardSettingsPage').then((module) => ({
  default: module.CatalogProductCardSettingsPage
})));
const CatalogProductPageSettingsPage = lazy(() => import('../pages/CatalogProductPageSettingsPage').then((module) => ({
  default: module.CatalogProductPageSettingsPage
})));
const CatalogAuditPage = lazy(() => import('../pages/CatalogAuditPage').then((module) => ({
  default: module.CatalogAuditPage
})));
const CatalogPhotoParserPage = lazy(() => import('../pages/CatalogPhotoParserPage').then((module) => ({
  default: module.CatalogPhotoParserPage
})));
const CatalogPhotoParserSettingsPage = lazy(() => import('../pages/CatalogPhotoParserSettingsPage').then((module) => ({
  default: module.CatalogPhotoParserSettingsPage
})));
const ProfilePage = lazy(() => import('../pages/ProfilePage').then((module) => ({
  default: module.ProfilePage
})));
const AdminSystemPage = lazy(() => import('../pages/AdminSystemPage').then((module) => ({
  default: module.AdminSystemPage
})));
const TradeInWorkspacePage = lazy(() => import('../pages/TradeInWorkspacePage').then((module) => ({
  default: module.TradeInWorkspacePage
})));
const TradeInOverviewPage = lazy(() => import('../pages/TradeInOverviewPage').then((module) => ({
  default: module.TradeInOverviewPage
})));
const TradeInBuilderPage = lazy(() => import('../pages/TradeInBuilderPage').then((module) => ({
  default: module.TradeInBuilderPage
})));
const StoreMapPage = lazy(() => import('../pages/StoreMapPage').then((module) => ({
  default: module.StoreMapPage
})));
const BlogPostEditorPage = lazy(() => import('../pages/BlogPostEditorPage').then((module) => ({
  default: module.BlogPostEditorPage
})));
const MediaLibraryPage = lazy(() => import('../pages/MediaLibraryPage').then((module) => ({
  default: module.MediaLibraryPage
})));
const FacebookPublicationsPage = lazy(() => import('../pages/FacebookPublicationsPage').then((module) => ({
  default: module.FacebookPublicationsPage
})));
const HoroshopRelatedProductsPage = lazy(() => import('../pages/HoroshopRelatedProductsPage').then((module) => ({
  default: module.HoroshopRelatedProductsPage
})));
const HoroshopPhotoParserPage = lazy(() => import('../pages/HoroshopPhotoParserPage').then((module) => ({
  default: module.HoroshopPhotoParserPage
})));
const OnlineSupportPage = lazy(() => import('../pages/OnlineSupportPage').then((module) => ({
  default: module.OnlineSupportPage
})));
const PopupBannersPage = lazy(() => import('../pages/PopupBannersPage').then((module) => ({
  default: module.PopupBannersPage
})));
const ZeroBlockPage = lazy(() => import('../popup-banners/zero-block/ZeroBlockPage'));
const CreateZeroBlockCampaignPage = lazy(() => import('../popup-banners/zero-block/ZeroBlockPage').then((module) => ({
  default: module.CreateZeroBlockCampaignPage
})));
const ZeroBlockContactsPage = lazy(() => import('../popup-banners/zero-block/ZeroBlockPage').then((module) => ({
  default: module.ZeroBlockContactsPage
})));
const PromoCodesPage = lazy(() => import('../pages/PromoCodesPage').then((module) => ({
  default: module.PromoCodesPage
})));
const HoroshopCatalogMenuPage = lazy(() => import('../pages/HoroshopCatalogMenuPage').then((module) => ({
  default: module.HoroshopCatalogMenuPage
})));
const HoroshopCartThemePage = lazy(() => import('../pages/HoroshopCartThemePage').then((module) => ({
  default: module.HoroshopCartThemePage
})));
const HoroshopTitleLabelsPage = lazy(() => import('../pages/HoroshopTitleLabelsPage').then((module) => ({
  default: module.HoroshopTitleLabelsPage
})));
const HoroshopCheckoutTelegramPage = lazy(() => import('../pages/HoroshopCheckoutTelegramPage').then((module) => ({
  default: module.HoroshopCheckoutTelegramPage
})));
const AnalyticsPage = lazy(() => import('../pages/AnalyticsPage').then((module) => ({
  default: module.AnalyticsPage
})));

function ProtectedRoute() {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <LoadingScreen />;
  if (status === 'unavailable') return <ServiceUnavailableScreen />;
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return <Outlet />;
}

function AnonymousRoute() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <LoadingScreen />;
  if (status === 'unavailable') return <ServiceUnavailableScreen />;
  const authorizationReturn = location.pathname === '/login'
    && (getSmartSearchReturnPath(location.search) || getPhotoMcpReturnPath(location.search));
  if (status === 'authenticated' && !authorizationReturn) {
    return <Navigate to="/" replace />;
  }
  return <Outlet />;
}

function AccessManagementRoute() {
  const { user } = useAuth();
  if (user?.role !== 'admin' && !user?.canManageToolAccess) return <Navigate to="/" replace />;
  return <Outlet />;
}

function AdminOnlyRoute() {
  const { user } = useAuth();
  if (user?.role !== 'admin') return <Navigate to="/" replace />;
  return <Outlet />;
}

function WorkspaceShell() {
  return <BannerWorkspaceProvider><AppShell /></BannerWorkspaceProvider>;
}

function CatalogLegacyRedirect() {
  const location = useLocation();
  return <Navigate to={`/catalog/products${location.search}`} replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/mcp-connect/:id" element={<PhotoMcpConsentPage />} />
      <Route element={<AnonymousRoute />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
      </Route>

      <Route element={<ProtectedRoute />}>
        <Route element={<ToolAccessRoute tool="used_smartphones_catalog" />}>
          <Route path="tools/used-smartphones" element={<CatalogLegacyRedirect />} />
          <Route path="catalog" element={<Suspense fallback={<LoadingScreen />}><CatalogWorkspacePage /></Suspense>}>
            <Route index element={<Navigate to="products" replace />} />
            <Route path="products" element={<Suspense fallback={<LoadingScreen />}><UsedSmartphonesCatalogPage /></Suspense>} />
            <Route path="archive" element={<Suspense fallback={<LoadingScreen />}><CatalogArchivePage /></Suspense>} />
            <Route path="imports" element={<Navigate to="/catalog/audit?source=xlsx" replace />} />
            <Route path="brands" element={<Suspense fallback={<LoadingScreen />}><CatalogBrandsPage /></Suspense>} />
            <Route path="characteristics" element={<Suspense fallback={<LoadingScreen />}><CatalogCharacteristicsPage /></Suspense>} />
            <Route path="filters" element={<Navigate to="characteristics" replace />} />
            <Route path="storefront" element={<Suspense fallback={<LoadingScreen />}><CatalogStorefrontSettingsPage /></Suspense>} />
            <Route path="header-footer" element={<Suspense fallback={<LoadingScreen />}><CatalogHeaderFooterSettingsPage /></Suspense>} />
            <Route path="product-card" element={<Suspense fallback={<LoadingScreen />}><CatalogProductCardSettingsPage /></Suspense>} />
            <Route path="product-page" element={<Suspense fallback={<LoadingScreen />}><CatalogProductPageSettingsPage /></Suspense>} />
            <Route path="photo-parser" element={<Suspense fallback={<LoadingScreen />}><CatalogPhotoParserPage /></Suspense>} />
            <Route path="photo-parser/settings" element={<Suspense fallback={<LoadingScreen />}><CatalogPhotoParserSettingsPage /></Suspense>} />
            <Route path="preview" element={<Navigate to="/catalog/storefront" replace />} />
            <Route path="audit" element={<Suspense fallback={<LoadingScreen />}><CatalogAuditPage /></Suspense>} />
          </Route>
        </Route>
        <Route element={<ToolAccessRoute tool="trade_in" />}>
          <Route path="trade-in" element={<Suspense fallback={<LoadingScreen />}><TradeInWorkspacePage /></Suspense>}>
            <Route index element={<Navigate to="overview" replace />} />
            <Route path="overview" element={<Suspense fallback={<LoadingScreen />}><TradeInOverviewPage /></Suspense>} />
            <Route path="editor" element={<Suspense fallback={<LoadingScreen />}><TradeInBuilderPage /></Suspense>} />
            <Route path="prototype" element={<Navigate to="../editor" replace />} />
          </Route>
        </Route>
        <Route element={<ToolAccessRoute tool="site_themes" />}>
          <Route path="tools/site-themes" element={<Suspense fallback={<LoadingScreen />}><SiteThemesPage /></Suspense>} />
        </Route>
        <Route element={<ToolAccessRoute tool="popup_banners" />}>
          <Route path="tools/popup-banners/zero-block/:id" element={<Suspense fallback={<LoadingScreen />}><ZeroBlockPage /></Suspense>} />
        </Route>
        <Route element={<WorkspaceShell />}>
          <Route index element={<DashboardPage />} />
          <Route path="tasks" element={<TasksPage />} />
          <Route path="profile" element={<Suspense fallback={<LoadingScreen />}><ProfilePage /></Suspense>} />
          <Route path="analytics" element={<Suspense fallback={<LoadingScreen />}><AnalyticsPage /></Suspense>} />
          <Route path="analytics/:tool" element={<Suspense fallback={<LoadingScreen />}><AnalyticsPage /></Suspense>} />
          <Route path="tools" element={<ToolsPage />} />
          <Route element={<ToolAccessRoute tool="seller_photos" />}>
            <Route path="tools/seller-photos" element={<Suspense fallback={<LoadingScreen />}><SellerPhotosPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="utm_generator" />}>
            <Route path="tools/utm-generator" element={<Suspense fallback={<LoadingScreen />}><UtmGeneratorPage /></Suspense>} />
          </Route>
          <Route path="tools/horoshop-widgets" element={<Suspense fallback={<LoadingScreen />}><HoroshopWidgetsPage /></Suspense>} />
          <Route element={<ToolAccessRoute tool="information_pages" />}>
            <Route path="tools/information-pages" element={<Suspense fallback={<LoadingScreen />}><InformationPagesPage /></Suspense>} />
          </Route>
          <Route path="tools/chat" element={<Navigate to="/chat" replace />} />
          <Route element={<ToolAccessRoute tool="banner_grid" />}>
            <Route path="tools/banner-grid" element={<BannerBuilderPage />} />
            <Route path="tools/saved-grids" element={<Navigate to="/tools/banner-grid?tab=grids" replace />} />
            <Route path="tools/saved-banners" element={<Navigate to="/tools/banner-grid?tab=banners" replace />} />
          </Route>
          <Route element={<ToolAccessRoute tool="product_selection" />}>
            <Route path="tools/product-selection" element={<ProductSelectionPage />} />
            <Route path="tools/thematic-campaigns" element={<Suspense fallback={<LoadingScreen />}><ThematicCampaignsPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="trade_in_calculator" />}>
            <Route path="tools/trade-in-calculators" element={<Suspense fallback={<LoadingScreen />}><TradeInCalculatorsPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="blog_publications" />}>
            <Route path="tools/blog-publications" element={<BlogPublicationsPage />} />
            <Route path="tools/blog-publications/media" element={<Suspense fallback={<LoadingScreen />}><MediaLibraryPage /></Suspense>} />
            <Route path="tools/blog-publications/:publicationId/editor" element={<Suspense fallback={<LoadingScreen />}><BlogPostEditorPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="applications" />}>
            <Route path="tools/applications" element={<Suspense fallback={<LoadingScreen />}><ApplicationsPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="form_builder" />}>
            <Route path="tools/forms" element={<Suspense fallback={<LoadingScreen />}><FormsBuilderPage /></Suspense>} />
            <Route path="tools/form-buttons" element={<Suspense fallback={<LoadingScreen />}><FormButtonsPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="chat" />}>
            <Route path="chat" element={<Suspense fallback={<LoadingScreen />}><ChatPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="store_map" />}>
            <Route path="tools/store-map" element={<Suspense fallback={<LoadingScreen />}><StoreMapPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="facebook_group_publications" />}>
            <Route path="tools/facebook-publications" element={<Suspense fallback={<LoadingScreen />}><FacebookPublicationsPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_related_products" />}>
            <Route path="tools/horoshop-related-products" element={<Suspense fallback={<LoadingScreen />}><HoroshopRelatedProductsPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_stickers" />}>
            <Route path="tools/horoshop-stickers" element={<Suspense fallback={<LoadingScreen />}><HoroshopStickersPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_modification_parameters" />}>
            <Route path="tools/horoshop-modification-parameters" element={<Suspense fallback={<LoadingScreen />}><HoroshopParametersPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_selections" />}>
            <Route path="tools/horoshop-selections" element={<Suspense fallback={<LoadingScreen />}><HoroshopSelectionsPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_feeds" />}>
            <Route path="tools/horoshop-feeds" element={<Suspense fallback={<LoadingScreen />}><HoroshopFeedsPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_product_fields" />}>
            <Route path="tools/horoshop-product-fields" element={<Suspense fallback={<LoadingScreen />}><HoroshopProductFieldsPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_popularity" />}>
            <Route path="tools/horoshop-popularity" element={<Suspense fallback={<LoadingScreen />}><HoroshopPopularityPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_photo_parser" />}>
            <Route path="tools/horoshop-photo-parser" element={<Suspense fallback={<LoadingScreen />}><HoroshopPhotoParserPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="online_support" />}>
            <Route path="tools/online-support" element={<Suspense fallback={<LoadingScreen />}><OnlineSupportPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="popup_banners" />}>
            <Route path="tools/popup-banners" element={<Suspense fallback={<LoadingScreen />}><PopupBannersPage /></Suspense>} />
            <Route path="tools/popup-banners/zero-block/new" element={<Suspense fallback={<LoadingScreen />}><CreateZeroBlockCampaignPage /></Suspense>} />
            <Route path="tools/popup-banners/zero-block/contacts" element={<Suspense fallback={<LoadingScreen />}><ZeroBlockContactsPage /></Suspense>} />
            <Route path="tools/popup-banners/builder/:id?" element={<Navigate to="/tools/popup-banners" replace />} />
            <Route path="tools/popup-banners/prototypes/*" element={<Navigate to="/tools/popup-banners" replace />} />
            <Route path="tools/popup-banners/legacy" element={<Navigate to="/tools/popup-banners" replace />} />
            <Route path="tools/promo-codes" element={<Suspense fallback={<LoadingScreen />}><PromoCodesPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_catalog_menu" />}>
            <Route path="tools/horoshop-catalog-menu" element={<Suspense fallback={<LoadingScreen />}><HoroshopCatalogMenuPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_cart_theme" />}>
            <Route path="tools/horoshop-cart-theme" element={<Suspense fallback={<LoadingScreen />}><HoroshopCartThemePage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_title_labels" />}>
            <Route path="tools/horoshop-title-labels" element={<Suspense fallback={<LoadingScreen />}><HoroshopTitleLabelsPage /></Suspense>} />
          </Route>
          <Route element={<ToolAccessRoute tool="horoshop_checkout_telegram" />}>
            <Route path="tools/horoshop-checkout-telegram" element={<Suspense fallback={<LoadingScreen />}><HoroshopCheckoutTelegramPage /></Suspense>} />
          </Route>
          <Route element={<AccessManagementRoute />}>
            <Route path="admin/users" element={<AdminUsersPage />} />
          </Route>
          <Route element={<AdminOnlyRoute />}>
            <Route path="admin/system" element={<Suspense fallback={<LoadingScreen />}><AdminSystemPage /></Suspense>} />
            <Route path="admin/integrations" element={<AdminIntegrationsPage />} />
            <Route path="admin/backups" element={<AdminBackupsPage />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
