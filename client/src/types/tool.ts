export type ToolId = 'banner_grid' | 'product_selection' | 'blog_publications' | 'chat' | 'applications' | 'form_builder' | 'used_smartphones_catalog' | 'trade_in' | 'trade_in_calculator' | 'information_pages' | 'store_map' | 'facebook_group_publications' | 'horoshop_related_products' | 'horoshop_photo_parser' | 'online_support' | 'popup_banners' | 'horoshop_catalog_menu' | 'horoshop_cart_theme' | 'horoshop_title_labels' | 'horoshop_checkout_telegram' | 'horoshop_stickers' | 'horoshop_popularity' | 'horoshop_feeds' | 'site_themes' | 'horoshop_product_fields' | 'utm_generator' | 'horoshop_selections' | 'horoshop_modification_parameters' | 'seller_photos';

export interface UserToolAccess {
  tools: ToolId[];
  canManageToolAccess: boolean;
  twoFactorEnabled: boolean;
  requiresTwoFactorTools: ToolId[];
  toolRequirements: ToolSecurityRequirement[];
  canManageToolRequirements: boolean;
}

export interface ToolSecurityRequirement {
  toolId: ToolId;
  requiresTwoFactor: boolean;
  updatedAt: string | null;
}

export interface ToolCatalogItem {
  toolId: ToolId;
  granted: boolean;
  accessible: boolean;
  blockedByTwoFactor: boolean;
  requiresTwoFactor: boolean;
}

export interface ToolCatalog {
  tools: ToolCatalogItem[];
  twoFactorEnabled: boolean;
}
