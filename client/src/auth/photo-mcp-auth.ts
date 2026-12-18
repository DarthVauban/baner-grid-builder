const consentPathPattern = /^\/mcp-connect\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function getPhotoMcpReturnPath(search: string) {
  const values = new URLSearchParams(search).getAll('returnTo');
  return values.length === 1 && consentPathPattern.test(values[0]) ? values[0] : null;
}

export function redirectToPhotoMcpClient(redirectUrl: string) {
  window.location.assign(redirectUrl);
}
