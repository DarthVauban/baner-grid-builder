export function horoshopDesktopTextPageLayoutStyles(frameSelector) {
  const desktopLayout = `.layout:has(> .layout-main > .layout-main-inner > section.page ${frameSelector})`;
  return `
${desktopLayout} > aside.layout-aside:has(nav.sideMenu) {
  display: none !important;
}
${desktopLayout}:has(> aside.layout-aside nav.sideMenu) > .layout-main > .layout-main-inner {
  padding-left: 0 !important;
}
`;
}
