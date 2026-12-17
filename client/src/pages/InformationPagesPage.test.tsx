import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { informationPagesApi } from '../lib/api-information-pages';
import type { InformationPage } from '../types/information-page';
import InformationPagesPage from './InformationPagesPage';

vi.mock('../toast/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
afterEach(() => vi.restoreAllMocks());

const repair: InformationPage = {
  id: 'repair', revision: 1, published: null, updatedAt: '2026-12-17T00:00:00Z',
  draft: { name: 'Ремонт смартфонів', pathname: '', template: 'repair', bodyHtml: '', formId: null }
};
const article: InformationPage = {
  ...repair, id: 'delivery', draft: { ...repair.draft, name: 'Доставка', template: 'article', bodyHtml: '<p>Умови доставки</p>' }
};

it('opens the finished repair page inline and keeps its publication settings separate', async () => {
  vi.spyOn(informationPagesApi, 'list').mockResolvedValue({ pages: [article, repair], forms: [], storeDomain: 'mobiletrend.com.ua' });
  vi.spyOn(informationPagesApi, 'update').mockResolvedValue({ ...repair, revision: 2, draft: { ...repair.draft, pathname: '/remont-smartfoniv' } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><InformationPagesPage /></MemoryRouter></QueryClientProvider>);

  const frame = await screen.findByTitle(repair.draft.name);
  expect(frame.tagName).toBe('IFRAME');
  expect(frame).toHaveAttribute('src', '/api/information-pages/repair/preview');
  expect(screen.queryByRole('textbox', { name: 'Шлях у Хорошопі' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Налаштування' }));
  expect(screen.queryByTitle(repair.draft.name)).not.toBeInTheDocument();
  const pathname = screen.getByRole('textbox', { name: 'Шлях у Хорошопі' });
  fireEvent.change(pathname, { target: { value: '/remont-smartfoniv/' } });
  expect(screen.queryByRole('textbox', { name: 'Вміст HTML' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Макет сторінки' }));
  expect(screen.getByTitle(repair.draft.name)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Налаштування' }));
  expect(screen.getByRole('textbox', { name: 'Шлях у Хорошопі' })).toHaveValue('/remont-smartfoniv/');
  expect(screen.queryByRole('button', { name: 'Форма заявок' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Зберегти чернетку' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Опублікувати сторінку' })).toBeEnabled());
});
