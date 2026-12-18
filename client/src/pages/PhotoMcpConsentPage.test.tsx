import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { getPhotoMcpReturnPath, redirectToPhotoMcpClient } from '../auth/photo-mcp-auth';
import { PhotoMcpConsentPage } from './PhotoMcpConsentPage';

const mocks = vi.hoisted(() => ({ status: 'authenticated' }));
vi.mock('../auth/AuthContext', () => ({
  useAuth: () => ({ status: mocks.status, user: { email: 'manager@example.com' } })
}));
vi.mock('../auth/photo-mcp-auth', async (importOriginal) => ({
  ...await importOriginal<typeof import('../auth/photo-mcp-auth')>(),
  redirectToPhotoMcpClient: vi.fn()
}));

const id = '10000000-0000-4000-8000-000000000001';
const path = `/mcp-connect/${id}`;
const consent = {
  id, clientName: 'Codex', redirectUri: 'http://127.0.0.1:4321/callback/codex',
  expiresAt: '2099-01-01T00:00:00Z', scope: 'horoshop:photos'
};

function LoginDestination() {
  return <p>{useLocation().search}</p>;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/mcp-connect/:id" element={<PhotoMcpConsentPage />} />
        <Route path="/login" element={<LoginDestination />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>);
}

describe('Photo MCP OAuth consent', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(redirectToPhotoMcpClient).mockClear();
    mocks.status = 'authenticated';
  });

  it('accepts only a Workspace consent URL as a login return destination', () => {
    const query = (returnTo: string) => `?${new URLSearchParams({ returnTo })}`;
    expect(getPhotoMcpReturnPath(query(path))).toBe(path);
    for (const value of ['//evil.example', `https://evil.example${path}`, `${path}?x=1`, `${path}#x`, '/mcp-connect/not-an-id']) {
      expect(getPhotoMcpReturnPath(query(value))).toBeNull();
    }
    expect(getPhotoMcpReturnPath(`${query(path)}&returnTo=${encodeURIComponent(path)}`)).toBeNull();
  });

  it('sends an unsigned-in visitor through Workspace login with the consent request preserved', async () => {
    mocks.status = 'anonymous';
    const load = vi.spyOn(api.horoshopPhotos, 'mcpOAuthRequest').mockResolvedValue(consent);
    renderPage();
    expect(await screen.findByText(`?${new URLSearchParams({ returnTo: path })}`)).toBeVisible();
    expect(load).not.toHaveBeenCalled();
  });

  it('shows the user, client, callback and scopes before sending a consent decision', async () => {
    vi.spyOn(api.horoshopPhotos, 'mcpOAuthRequest').mockResolvedValue(consent);
    const decide = vi.spyOn(api.horoshopPhotos, 'decideMcpOAuthRequest').mockResolvedValue({
      redirectUrl: 'http://127.0.0.1:4321/callback/codex?code=one-time-code&state=state'
    });
    renderPage();
    expect(await screen.findByText('Codex')).toBeVisible();
    expect(screen.getByText('manager@example.com')).toBeVisible();
    expect(screen.getByText('127.0.0.1:4321')).toBeVisible();
    expect(screen.getByText('Читати ваші вибірки товарів Хорошоп')).toBeVisible();
    expect(decide).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Дозволити доступ' }));
    await waitFor(() => expect(decide).toHaveBeenCalledWith(id, true));
    expect(redirectToPhotoMcpClient).toHaveBeenCalledWith('http://127.0.0.1:4321/callback/codex?code=one-time-code&state=state');
  });

  it('returns the denial to the initiating client', async () => {
    vi.spyOn(api.horoshopPhotos, 'mcpOAuthRequest').mockResolvedValue(consent);
    const decide = vi.spyOn(api.horoshopPhotos, 'decideMcpOAuthRequest').mockResolvedValue({
      redirectUrl: 'http://127.0.0.1:4321/callback/codex?error=access_denied'
    });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Відхилити' }));
    await waitFor(() => expect(decide).toHaveBeenCalledWith(id, false));
    expect(redirectToPhotoMcpClient).toHaveBeenCalledWith('http://127.0.0.1:4321/callback/codex?error=access_denied');
  });
});
