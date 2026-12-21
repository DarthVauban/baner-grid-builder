import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialogProvider } from '../dialogs/ConfirmDialogContext';
import { api } from '../lib/api';
import { ToastProvider } from '../toast/ToastContext';
import type { HoroshopCatalogFeed } from '../types/horoshop-catalog';
import type { HoroshopPhotoBatch, HoroshopPhotoSelection, HoroshopPhotoSelectionSummary } from '../types/horoshop-photo';
import { HoroshopPhotoParserPage } from './HoroshopPhotoParserPage';

const summary: HoroshopPhotoSelectionSummary = {
  id: 'selection-1',
  name: 'Нові смартфони',
  matchedCount: 2,
  ambiguousCount: 0,
  unmatchedCount: 1,
  createdAt: '2026-08-20T08:00:00.000Z',
  updatedAt: '2026-08-20T08:00:00.000Z'
};

const selection: HoroshopPhotoSelection = {
  id: summary.id,
  name: summary.name,
  inputLines: ['PHONE-1', 'PHONE-1-BLACK', 'UNKNOWN'],
  resolution: { ambiguous: [], unmatched: ['UNKNOWN'] },
  products: [{
    itemIds: ['item-1', 'item-2'],
    inputs: ['PHONE-1', 'PHONE-1-BLACK'],
    includeAllModifications: true,
    id: 'product-1',
    sku: 'PHONE-1',
    title: 'Смартфон Example One',
    imageUrl: 'https://cdn.example/phone.webp',
    canonicalUrl: 'https://photo-shop.example/phone-one/',
    commonDraft: {
      id: null,
      productId: 'product-1',
      modificationId: null,
      targetType: 'gallery_common',
      sourceUrl: '',
      parseStatus: 'idle',
      publishStatus: 'draft',
      foundCount: 0,
      errorMessage: '',
      errors: [],
      publishedAt: null,
      currentImages: ['https://cdn.example/current.webp'],
      assets: []
    },
    modifications: [{
      id: 'modification-black',
      sku: 'PHONE-1-BLACK',
      title: 'Example One Black',
      imageUrl: 'https://cdn.example/black.webp',
      draft: {
        id: 'draft-black',
        productId: 'product-1',
        modificationId: 'modification-black',
        targetType: 'images',
        sourceUrl: 'https://supplier.example/phone-one-black',
        parseStatus: 'ready',
        publishStatus: 'draft',
        foundCount: 1,
        errorMessage: '',
        errors: [],
        publishedAt: null,
        currentImages: [],
        assets: [{
          id: 'asset-1',
          mediaAssetId: 'media-1',
          sourceUrl: 'https://supplier.example/black.jpg',
          url: '/media/catalog/library/black.webp',
          width: 1200,
          height: 1200,
          size: 100_000,
          selected: true,
          sortOrder: 0
        }]
      }
    }, {
      id: 'modification-without-title',
      sku: 'PHONE-1-SILVER',
      title: 'PHONE-1-SILVER',
      imageUrl: '',
      draft: {
        id: null,
        productId: 'product-1',
        modificationId: 'modification-without-title',
        targetType: 'images',
        sourceUrl: '',
        parseStatus: 'idle',
        publishStatus: 'draft',
        foundCount: 0,
        errorMessage: '',
        errors: [],
        publishedAt: null,
        currentImages: [],
        assets: []
      }
    }]
  }],
  createdAt: summary.createdAt,
  updatedAt: summary.updatedAt
};

const filterFeed: HoroshopCatalogFeed = {
  integration: {
    configured: true,
    status: 'connected',
    storeDomain: 'photo-shop.example',
    pollingIntervalMinutes: 15,
    lastSyncAt: '2026-08-20T08:00:00.000Z',
    lastError: null,
    counts: { categories: 1, stickers: 2, products: 7, modifications: 12 },
    latestRun: null
  },
  items: [],
  categories: [{
    externalId: 'phones', parentExternalId: null, titles: { uk: 'Смартфони' }, productCount: 7
  }],
  availabilityOptions: ['В наявності', 'Немає в наявності'],
  total: 7,
  page: 1,
  pageSize: 10,
  pageCount: 1
};

function readySelection(): HoroshopPhotoSelection {
  const ready = structuredClone(selection);
  ready.products[0].modifications[1].draft = {
    ...ready.products[0].modifications[1].draft,
    id: 'draft-silver',
    parseStatus: 'ready',
    foundCount: 1,
    assets: [{
      id: 'asset-2',
      mediaAssetId: 'media-2',
      sourceUrl: 'https://supplier.example/silver.jpg',
      url: '/media/catalog/library/silver.webp',
      width: 1200,
      height: 1200,
      size: 90_000,
      selected: true,
      sortOrder: 0
    }]
  };
  return ready;
}

function staleBatch(selectionId = selection.id): HoroshopPhotoBatch {
  return {
    id: 'batch-stale',
    selectionId,
    status: 'queued',
    requestedCount: 10,
    counts: { queued: 1, running: 0, success: 1, partial: 0, failed: 0 },
    items: [{
      id: 'run-success', draftId: 'draft-black', status: 'success', sku: 'PHONE-1-BLACK',
      title: 'Example One Black', sourceUrl: '', adapterId: '', foundCount: 1, savedCount: 1,
      skippedCount: 0, errorMessage: '', errors: [], startedAt: null, completedAt: '2026-08-20T08:01:00.000Z'
    }, {
      id: 'run-queued', draftId: 'draft-silver', status: 'queued', sku: 'PHONE-1-SILVER',
      title: 'Example One Silver', sourceUrl: '', adapterId: '', foundCount: 0, savedCount: 0,
      skippedCount: 0, errorMessage: '', errors: [], startedAt: null, completedAt: null
    }],
    createdAt: '2026-08-20T08:00:00.000Z',
    startedAt: '2026-08-20T08:00:00.000Z',
    completedAt: null
  };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <ConfirmDialogProvider>
          <MemoryRouter><HoroshopPhotoParserPage /></MemoryRouter>
        </ConfirmDialogProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

async function confirmBulkPublication() {
  fireEvent.click(screen.getByRole('button', { name: 'Передати готові' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Замінити фотографії' }));
}

afterEach(() => vi.restoreAllMocks());
beforeEach(() => {
  vi.spyOn(api.horoshopPhotos, 'desktopDevices').mockResolvedValue([]);
});

describe('HoroshopPhotoParserPage', () => {
  it('shares parent feed marks and uses the server eligibility for the one-click action', async () => {
    const current = structuredClone(selection);
    current.canManageFeeds = true;
    current.products[0].feeds = { google: false, facebook: false, eligible: false };
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockImplementation(async () => structuredClone(current));
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    const update = vi.spyOn(api.horoshopPhotos, 'setSelectionFeeds').mockImplementation(async (_id, input) => {
      const feeds = current.products[0].feeds!;
      if ('allWithPhotos' in input && feeds.eligible) { feeds.google = true; feeds.facebook = true; }
      else if ('productId' in input) { if (input.google !== undefined) feeds.google = input.google; if (input.facebook !== undefined) feeds.facebook = input.facebook; }
      return structuredClone(current);
    });
    const publishFeeds = vi.spyOn(api.horoshopPhotos, 'publishSelectionFeeds').mockImplementation(async () => {
      current.products[0].feeds = { google: false, facebook: false, eligible: false };
      return { feedOperationIds: ['operation-1'] };
    });
    const publishPhotos = vi.spyOn(api.horoshopPhotos, 'publishSelection');
    renderPage();
    const bulk = await screen.findByRole('button', { name: /Google \+ Facebook для всіх із фото/ });
    expect(bulk).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Передати рекламні фіди (0)' })).toBeDisabled();
    const google = screen.getAllByRole('checkbox', { name: 'Google' });
    expect(google).toHaveLength(2);
    fireEvent.click(google[0]);
    await waitFor(() => expect(screen.getAllByRole('checkbox', { name: 'Google' }).every((checkbox) => (checkbox as HTMLInputElement).checked)).toBe(true));
    expect(update).toHaveBeenCalledWith(selection.id, { productId: 'product-1', google: true });
    expect(bulk).toBeDisabled();
    const submit = await screen.findByRole('button', { name: 'Передати рекламні фіди (1)' });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Передати рекламні фіди (0)' })).toBeDisabled());
    expect(publishFeeds).toHaveBeenCalledWith(selection.id, expect.anything());
    expect(publishPhotos).not.toHaveBeenCalled();
  });

  it('keeps MCP credentials in their own tab and preserves the selection form when switching back', async () => {
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([]);
    const credentials = vi.spyOn(api.horoshopPhotos, 'codexToken').mockResolvedValue({ expiresAt: null });
    const connections = vi.spyOn(api.horoshopPhotos, 'mcpOAuthConnections').mockResolvedValueOnce([{
      id: 'grant-1', clientName: 'Codex', redirectUri: 'http://127.0.0.1:4444/callback',
      createdAt: '2026-08-20T08:00:00Z', expiresAt: '2026-09-20T08:00:00Z'
    }]).mockResolvedValue([]);
    const revokeOAuth = vi.spyOn(api.horoshopPhotos, 'revokeMcpOAuthConnection').mockResolvedValue(undefined);
    const issue = vi.spyOn(api.horoshopPhotos, 'issueCodexToken').mockResolvedValue({ token: 'test-copy-token', expiresAt: '2027-01-14T10:00:00Z' });
    const revoke = vi.spyOn(api.horoshopPhotos, 'revokeCodexToken').mockResolvedValue(undefined);
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    renderPage();

    expect(screen.getByRole('tab', { name: 'Вибірки', selected: true })).toBeVisible();
    expect(screen.queryByLabelText('Адреса MCP')).not.toBeInTheDocument();
    expect(credentials).not.toHaveBeenCalled();
    expect(connections).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Назва вибірки'), 'Робоча вибірка');

    await user.click(screen.getByRole('tab', { name: 'Підключення MCP' }));
    expect(screen.getByRole('tabpanel', { name: 'Підключення MCP' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Створити вибірку' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Адреса MCP')).toHaveValue(`${window.location.origin}/mcp`);
    await user.click(screen.getByRole('button', { name: 'Скопіювати адресу' }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/mcp`);
    expect(await screen.findByText('Активні: 1')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Відкликати OAuth-підключення Codex' }));
    expect(revokeOAuth).toHaveBeenCalledWith('grant-1');
    expect(await screen.findByText('Підключень немає')).toBeVisible();

    await screen.findByText('Токен не створено');
    await user.click(screen.getByRole('button', { name: 'Створити токен' }));
    expect(await screen.findByLabelText('Новий токен')).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Скопіювати токен' }));
    expect(writeText).toHaveBeenCalledWith('test-copy-token');
    expect(issue).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Замінити токен' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Відкликати токен' }));
    expect(await screen.findByText('Токен не створено')).toBeVisible();
    expect(revoke).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('tab', { name: 'Вибірки' }));
    expect(screen.getByLabelText('Назва вибірки')).toHaveValue('Робоча вибірка');
    expect(screen.queryByLabelText('Новий токен')).not.toBeInTheDocument();
  });

  it('shows Codex preview readiness separately from photos sent to Workspace', async () => {
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValue(selection);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    const progress = vi.spyOn(api.horoshopPhotos, 'codexSelection').mockResolvedValue({
      id: selection.id, name: selection.name, targets: [{
        productId: 'product-1', modificationId: 'modification-black', title: 'Example One Black', sku: 'PHONE-1-BLACK',
        status: 'ready_for_review', sourceUrl: 'https://comfy.ua/example-black', reason: 'Збіг моделі й кольору',
        previewCount: 3, previewErrorCount: 1, transferredCount: 0
      }]
    });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Прогрес Codex' }));
    expect(await screen.findByText('1 до перегляду у Фото Парсері · 0 у робочому просторі')).toBeInTheDocument();
    expect(screen.getByText('До перегляду · 3 фото · Без прев’ю 1')).toBeInTheDocument();
    expect(progress).toHaveBeenCalledWith(selection.id);
  });

  it('copies parallel search instructions and displays worker and parser progress independently', async () => {
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValue(selection);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    const user = userEvent.setup();
    const clipboard = vi.spyOn(navigator.clipboard, 'writeText');
    vi.spyOn(api.horoshopPhotos, 'codexSelection').mockResolvedValue({
      id: selection.id, name: selection.name,
      search: {
        id: 'search-1', status: 'searching', startedAt: '2026-08-20T08:00:00Z', finishedAt: null,
        workerLimit: 10, activeWorkers: 4, total: 5, pendingCount: 0, searchingCount: 4, recheckCount: 1, manufacturerCount: 1, illustratorCount: 1,
        foundCount: 1, notFoundCount: 0, waitingParserCount: 0, readyCount: 1, receivedCount: 0, preparedCount: 1, attentionCount: 0,
        workers: [
          { id: 1, status: 'searching', currentTarget: { title: 'Example One Silver', sku: 'PHONE-1-SILVER' }, checked: 1, found: 1 },
          { id: 2, role: 'manufacturer', status: 'searching', currentTarget: { title: 'White', sku: 'WHITE' }, checked: 2, found: 1 },
          { id: 3, role: 'recheck', status: 'searching', currentTarget: { title: 'Red', sku: 'RED' }, checked: 1, found: 0 },
          { id: 9, role: 'manufacturer', status: 'idle', currentTarget: null, checked: 1, found: 1 },
          { id: 10, role: 'illustrator', status: 'searching', currentTarget: { title: 'Blue', sku: 'BLUE' }, checked: 0, found: 0 }
        ]
      },
      targets: [
        { productId: 'product-1', modificationId: 'modification-black', title: 'Example One Black', sku: 'PHONE-1-BLACK',
          status: 'ready_for_review', sourceUrl: 'https://comfy.ua/example-black', reason: 'Збіг', previewCount: 3,
          previewErrorCount: 0, transferredCount: 0, searchStatus: 'found' },
        { productId: 'product-1', modificationId: 'modification-without-title', title: 'Example One Silver', sku: 'PHONE-1-SILVER',
          status: 'needs_source', sourceUrl: '', reason: '', previewCount: 0, previewErrorCount: 0, transferredCount: 0,
          searchStatus: 'searching', searchWorker: 1 },
        { productId: 'product-1', modificationId: 'white', title: '(Тех.Пак)White', searchQuery: 'White', sku: 'WHITE',
          status: 'needs_attention', sourceUrl: '', reason: '', previewCount: 0, previewErrorCount: 0, transferredCount: 0,
          searchStatus: 'searching', searchStage: 'manufacturer', searchWorker: 2 },
        { productId: 'product-1', modificationId: 'red', title: 'Red', sku: 'RED',
          status: 'needs_source', sourceUrl: '', reason: '', previewCount: 0, previewErrorCount: 0, transferredCount: 0,
          searchStatus: 'searching', searchStage: 'recheck', searchWorker: 3, recheckExcludedWorker: 1 },
        { productId: 'product-1', modificationId: 'modification-blue', title: 'Blue', sku: 'BLUE',
          status: 'needs_attention', sourceUrl: '', reason: '', previewCount: 0, previewErrorCount: 0, transferredCount: 0,
          searchStatus: 'searching', searchStage: 'illustrator', searchWorker: 10 }
      ]
    });
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Скопіювати завдання для Codex' }));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('доступну кількість субагентів до 10'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('workerLimit=10'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('horoshop_photo_submit_manufacturer'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('Офіційний каталог виробника → офіційні дистриб’ютори → спеціалізовані інтернет-магазини → Alibaba → AliExpress → 1688 → інші міжнародні майданчики'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('У checkedSources переліч ключі з referencePriority'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('target.searchQuery'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('скороти запит до бренду й моделі'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('Якщо кабель не вказаний, не вимагай його'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('recheckExcludedWorker'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('claim.role=manufacturer'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('horoshop_photo_get_reference'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('horoshop_photo_submit_illustration'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('horoshop_photo_claim_search_target'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('horoshop_photo_submit_search_result'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('Google через Browser Use в Chrome'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('одну власну вкладку Chrome'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('Rozetka, ALLO, COMFY, Foxtrot. Prom використовуй лише якщо'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('цільові запити Google з site:rozetka.com.ua, site:allo.ua, site:comfy.ua, site:foxtrot.com.ua'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('перевір кінцеву адресу після всіх перенаправлень'));
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('Категорії, списки, результати пошуку'));
    expect(await screen.findByRole('progressbar', { name: 'Пошук джерел' })).toHaveAttribute('value', '1');
    expect(screen.getByRole('progressbar', { name: 'Фото підготовлено' })).toHaveAttribute('value', '1');
    expect(screen.getByText('Субагенти активні').parentElement).toHaveTextContent('4 / 10');
    expect(screen.getByText('2 · Розширений пошук')).toBeVisible();
    expect(screen.getByText('3 · Повторна перевірка')).toBeVisible();
    expect(screen.getByText('Повторно перевіряє субагент 3')).toBeVisible();
    expect(screen.getByText('(Тех.Пак)White')).toBeVisible();
    expect(screen.getByText('Запит Google · White')).toBeVisible();
    expect(screen.getByText('9 · Розширений пошук')).toBeVisible();
    expect(screen.getByText('10 · Ілюстратор')).toBeVisible();
    expect(screen.getByText('Підготовка зображення на білому фоні')).toBeVisible();
    expect(screen.getByRole('list', { name: 'Субагенти Codex' })).toHaveTextContent('Example One Silver');
    expect(screen.getByText('Шукає субагент 1')).toBeVisible();
  });

  it('shows verified cleanup and retained failed photos in publication history', async () => {
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([]);
    const entry = { id: 'history-1', article: 'PHONE-SUCCESS', targetType: 'images' as const,
      mode: 'replace' as const, outcome: 'published' as const, photoCount: 3,
      verificationStatus: 'verified' as const, cleanupStatus: 'completed' as const, retainedCount: 0,
      errorMessage: '', createdAt: summary.createdAt, publishedAt: summary.createdAt,
      verifiedAt: summary.createdAt, cleanedAt: summary.createdAt };
    const history = vi.spyOn(api.horoshopPhotos, 'history').mockResolvedValue([entry, {
      ...entry, id: 'history-2', article: 'PHONE-FAILED', outcome: 'failed',
      verificationStatus: 'unconfirmed', cleanupStatus: 'retained',
      errorMessage: 'Хорошоп відхилив фотографії.', verifiedAt: null, cleanedAt: null
    }]);
    renderPage();
    expect(history).not.toHaveBeenCalled();
    const details = screen.getByText('Історія передачі фотографій').closest('details')!;
    details.open = true;
    fireEvent(details, new Event('toggle'));
    expect(await screen.findByText('PHONE-SUCCESS')).toBeInTheDocument();
    expect(screen.getByText('Передачу перевірено')).toBeInTheDocument();
    expect(screen.getByText('Копії зі сховища видалено')).toBeInTheDocument();
    expect(screen.getByText('PHONE-FAILED')).toBeInTheDocument();
    expect(screen.getByText('Фото залишено у сховищі')).toBeInTheDocument();
  });
  it('allows publishing ready drafts even when a parser batch is stale at 50 percent', async () => {
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValue(readySelection());
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(staleBatch());
    vi.spyOn(api.horoshopPhotos, 'batch').mockResolvedValue(staleBatch());
    const publish = vi.spyOn(api.horoshopPhotos, 'publishSelection')
      .mockResolvedValue({
        publishedDrafts: 2,
        publishedArticles: 2,
        failedDrafts: 0,
        failedArticles: 0,
        failures: [],
        selectionCleared: true,
        remainingTargets: 0
      });

    renderPage();

    expect(await screen.findByText('1 із 2 позицій')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    const publishButton = screen.getByRole('button', { name: 'Передати готові' });
    expect(publishButton).toBeEnabled();
    await confirmBulkPublication();
    await waitFor(() => expect(publish).toHaveBeenCalledWith(summary.id, 'replace', expect.any(Function)));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Поточна вибірка товарів' })).toHaveTextContent('Вибірок ще немає'));
  });

  it('does not offer already published drafts for individual or bulk publication', async () => {
    const published = readySelection();
    for (const modification of published.products[0].modifications) {
      modification.draft.publishStatus = 'published';
      modification.draft.publishedAt = '2026-08-20T09:00:00.000Z';
    }
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValue(published);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);

    renderPage();

    expect(await screen.findByText('Example One Black')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Передати готові' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Передати в Хорошоп' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Передано')).toHaveLength(2);
  });

  it('removes an individual modification from the selection after confirmation', async () => {
    const updated = structuredClone(selection);
    updated.products[0].modifications = updated.products[0].modifications.slice(1);
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValueOnce(selection).mockResolvedValue(updated);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    const remove = vi.spyOn(api.horoshopPhotos, 'removeSelectionTarget').mockResolvedValue(updated);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /видалити з вибірки «example one black»/i }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Видалити позицію' }));

    await waitFor(() => expect(screen.queryByText('Example One Black')).not.toBeInTheDocument());
    expect(remove).toHaveBeenCalledWith(summary.id, { productId: 'product-1', modificationId: 'modification-black' });
    expect(screen.getByText('PHONE-1-SILVER')).toBeInTheDocument();
  });

  it('publishes one draft in the current selection and refreshes the remaining positions', async () => {
    const updated = structuredClone(selection);
    updated.products[0].modifications = updated.products[0].modifications.slice(1);
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValueOnce(selection).mockResolvedValue(updated);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    const publish = vi.spyOn(api.horoshopPhotos, 'publishDraft').mockResolvedValue({
      publishedDrafts: 1, publishedArticles: 1, failedDrafts: 0, failedArticles: 0, failures: [], remainingTargets: 1
    });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Передати в Хорошоп' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Замінити фотографії' }));

    await waitFor(() => expect(screen.queryByText('Example One Black')).not.toBeInTheDocument());
    expect(publish).toHaveBeenCalledWith('draft-black', 'replace', summary.id);
    expect(screen.getByText('PHONE-1-SILVER')).toBeInTheDocument();
  });

  it('shows partial publication failures and refreshes the selection with only the remaining positions', async () => {
    const loadSummaries = vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    const remaining = readySelection();
    remaining.products[0].modifications = remaining.products[0].modifications.slice(1);
    const loadSelection = vi.spyOn(api.horoshopPhotos, 'selection')
      .mockResolvedValueOnce(readySelection()).mockResolvedValue(remaining);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    vi.spyOn(api.horoshopPhotos, 'publishSelection').mockResolvedValue({
      publishedDrafts: 1,
      publishedArticles: 1,
      failedDrafts: 1,
      failedArticles: 1,
      failures: [{ article: 'PHONE-1-SILVER', message: 'Хорошоп відхилив фотографії.', code: 'PHOTO_REJECTED' }],
      selectionCleared: false,
      remainingTargets: 1
    });

    renderPage();
    const publishButton = await screen.findByRole('button', { name: 'Передати готові' });
    await waitFor(() => expect(publishButton).toBeEnabled());
    await confirmBulkPublication();

    const warning = await screen.findByRole('alert');
    expect(warning).toHaveTextContent('Фото передано частково');
    expect(warning).toHaveTextContent('Передано 1 чернеток для 1 товарів');
    expect(warning).toHaveTextContent('PHONE-1-SILVER: Хорошоп відхилив фотографії.');
    await waitFor(() => expect(screen.queryByText('Example One Black')).not.toBeInTheDocument());
    expect(loadSelection.mock.calls.length).toBeGreaterThanOrEqual(2);
    await waitFor(() => expect(loadSummaries.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('refreshes the selection and its summary after a bulk publication error', async () => {
    const loadSummaries = vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    const loadSelection = vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValue(readySelection());
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    vi.spyOn(api.horoshopPhotos, 'publishSelection').mockRejectedValue(new Error('Хорошоп відхилив пакет фотографій.'));

    renderPage();
    const publishButton = await screen.findByRole('button', { name: 'Передати готові' });
    await waitFor(() => expect(publishButton).toBeEnabled());
    await confirmBulkPublication();

    expect(await screen.findByText('Хорошоп відхилив пакет фотографій.')).toBeInTheDocument();
    await waitFor(() => expect(loadSelection.mock.calls.length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(loadSummaries.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('does not show or apply an active batch from another selection', async () => {
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValue(readySelection());
    const activeBatch = vi.spyOn(api.horoshopPhotos, 'activeBatch')
      .mockResolvedValue(staleBatch('selection-other'));

    renderPage();

    expect(await screen.findByText('Example One Black')).toBeInTheDocument();
    expect(activeBatch).toHaveBeenCalledWith(summary.id);
    expect(screen.queryByText('Десктопний парсер обробляє вибірку')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Передати готові' })).toBeEnabled();
  });

  it('does not enable bulk publishing when ready drafts have no selected photos', async () => {
    const withoutSelectedPhotos = readySelection();
    for (const modification of withoutSelectedPhotos.products[0].modifications) {
      modification.draft.assets = modification.draft.assets.map((asset) => ({ ...asset, selected: false }));
    }
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValue(withoutSelectedPhotos);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);

    renderPage();

    expect(await screen.findByText('Example One Black')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Передати готові' })).toBeDisabled();
  });

  it('renders one flat card per modification and never uses an article as its title', async () => {
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValue(selection);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);

    const view = renderPage();

    expect(await screen.findByText('Смартфон Example One')).toBeInTheDocument();
    expect(screen.getByText('Example One Black')).toBeInTheDocument();
    expect(screen.queryByText('Спільна галерея всіх модифікацій')).not.toBeInTheDocument();
    expect(view.container.querySelector('.horoshop-photo-product__tree')).not.toBeInTheDocument();
    expect(view.container.querySelectorAll('.horoshop-photo-target')).toHaveLength(2);
    expect([...view.container.querySelectorAll('.horoshop-photo-target__identity strong')]
      .map((element) => element.textContent)).toEqual(['Example One Black', 'Смартфон Example One']);
    expect(screen.getByText('Не знайдено')).toBeInTheDocument();
    expect(screen.getByText('UNKNOWN')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Передати в Хорошоп' })).toBeInTheDocument();
  });

  it('allows dismissing unresolved matches without keeping the warning stuck in the interface', async () => {
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValue(selection);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);

    renderPage();

    expect(await screen.findByText('Не знайдено')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сховати повідомлення про збіги' }));
    expect(screen.queryByText('Не знайдено')).not.toBeInTheDocument();
    expect(screen.getByText('Смартфон Example One')).toBeInTheDocument();
  });

  it('paginates a large selection so only ten product cards are mounted at once', async () => {
    const largeSelection = structuredClone(selection);
    largeSelection.products = Array.from({ length: 15 }, (_, index) => ({
      itemIds: [`item-${index + 1}`],
      inputs: [`SKU-${index + 1}`],
      includeAllModifications: false,
      id: `product-${index + 1}`,
      sku: `SKU-${index + 1}`,
      title: `Товар ${index + 1}`,
      imageUrl: `https://cdn.example/product-${index + 1}.webp`,
      canonicalUrl: `https://photo-shop.example/product-${index + 1}/`,
      modifications: [],
      commonDraft: {
        id: null,
        productId: `product-${index + 1}`,
        modificationId: null,
        targetType: 'gallery_common',
        sourceUrl: '',
        parseStatus: 'idle',
        publishStatus: 'draft',
        foundCount: 0,
        errorMessage: '',
        errors: [],
        publishedAt: null,
        currentImages: [],
        assets: []
      }
    }));
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([{ ...summary, matchedCount: 15 }]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValue(largeSelection);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);

    const view = renderPage();

    expect(await screen.findAllByText('Показано 1–10 із 15')).toHaveLength(2);
    expect(view.container.querySelectorAll('.horoshop-photo-target')).toHaveLength(10);
    expect(screen.getByText('Товар 1')).toBeInTheDocument();
    expect(screen.queryByText('Товар 11')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Наступні товари' })[0]);
    expect(await screen.findAllByText('Показано 11–15 із 15')).toHaveLength(2);
    expect(view.container.querySelectorAll('.horoshop-photo-target')).toHaveLength(5);
    expect(screen.queryByText('Товар 1')).not.toBeInTheDocument();
    expect(screen.getByText('Товар 11')).toBeInTheDocument();
  });

  it('refreshes draft cards live while a desktop parser is connected', async () => {
    const pendingSelection = structuredClone(selection);
    pendingSelection.products[0].modifications[0].draft = {
      ...pendingSelection.products[0].modifications[0].draft,
      sourceUrl: '',
      parseStatus: 'queued',
      foundCount: 0,
      assets: []
    };
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    const loadSelection = vi.spyOn(api.horoshopPhotos, 'selection')
      .mockResolvedValueOnce(pendingSelection)
      .mockResolvedValue(selection);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    vi.mocked(api.horoshopPhotos.desktopDevices).mockResolvedValue([{
      id: 'desktop-1',
      name: 'Фото парсер',
      appVersion: '0.9.2',
      capabilities: { upload: true },
      pairedAt: '2026-08-20T08:00:00.000Z',
      lastSeenAt: '2026-08-20T08:00:00.000Z',
      revokedAt: null
    }]);

    renderPage();
    expect(await screen.findByText('Example One Black')).toBeInTheDocument();
    expect(screen.queryByText('Джерело, вибране у десктопному парсері')).not.toBeInTheDocument();

    await waitFor(() => expect(loadSelection.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 3_000 });
    expect(await screen.findByText('Джерело, вибране у десктопному парсері')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Передати в Хорошоп' })).toBeInTheDocument();
  });

  it('labels a manual desktop upload without an external link', async () => {
    const local = structuredClone(selection);
    Object.assign(local.products[0].modifications[0].draft, { sourceKind: 'local-files', sourceUrl: '' });
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([summary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockResolvedValue(local);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    renderPage();
    expect(await screen.findByText('Файли з комп’ютера')).toBeInTheDocument();
    expect(screen.queryByText('Джерело, вибране у десктопному парсері')).not.toBeInTheDocument();
  });

  it('creates an exact selection from newline-separated names and articles', async () => {
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([]);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    const createSelection = vi.spyOn(api.horoshopPhotos, 'createSelection').mockResolvedValue(selection);

    renderPage();
    fireEvent.change(screen.getByPlaceholderText('Наприклад, Нові iPhone'), {
      target: { value: 'Точкова вибірка' }
    });
    fireEvent.change(screen.getByPlaceholderText(/IPHONE-15-128-BLK/u), {
      target: { value: 'PHONE-1\n\nСмартфон Example One\nPHONE-1-BLACK' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Створити вибірку' }));

    await waitFor(() => expect(createSelection.mock.calls[0]?.[0]).toEqual({
      name: 'Точкова вибірка',
      entries: ['PHONE-1', 'Смартфон Example One', 'PHONE-1-BLACK']
    }));
    expect(await screen.findByText('Смартфон Example One')).toBeInTheDocument();
  });

  it('also creates a selection from catalog filters', async () => {
    vi.spyOn(api.horoshopPhotos, 'selections').mockResolvedValue([]);
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    vi.spyOn(api.horoshopCatalog, 'list').mockResolvedValue(filterFeed);
    const createFiltered = vi.spyOn(api.horoshopPhotos, 'createFilteredSelection').mockResolvedValue(selection);

    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Фільтри каталогу' }));
    fireEvent.change(await screen.findByLabelText('Пошук у каталозі'), { target: { value: 'iPhone' } });
    fireEvent.click(screen.getByRole('button', { name: 'Розділ' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Смартфони · 7' }));
    fireEvent.click(screen.getByRole('button', { name: 'Наявність' }));
    fireEvent.click(await screen.findByRole('option', { name: 'В наявності' }));
    fireEvent.click(screen.getByRole('button', { name: 'Видимість' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Лише приховані' }));
    fireEvent.click(screen.getByRole('button', { name: 'Фото у Хорошопі' }));
    fireEvent.click(await screen.findByRole('option', { name: 'З фото' }));
    fireEvent.click(screen.getByRole('button', { name: 'Створити вибірку' }));

    await waitFor(() => expect(createFiltered.mock.calls[0]?.[0]).toEqual({
      name: '',
      filters: {
        search: 'iPhone',
        category: 'phones',
        availability: 'В наявності',
        visibility: 'hidden',
        createdFrom: undefined,
        createdTo: undefined,
        photoStatus: 'with_photos'
      }
    }));
  });

  it('removes a deleted selection from the page immediately', async () => {
    const nextSummary = { ...summary, id: 'selection-2', name: 'Інша вибірка', matchedCount: 1 };
    const nextSelection = { ...selection, id: nextSummary.id, name: nextSummary.name };
    vi.spyOn(api.horoshopPhotos, 'selections')
      .mockResolvedValueOnce([summary, nextSummary])
      .mockResolvedValue([nextSummary]);
    vi.spyOn(api.horoshopPhotos, 'selection').mockImplementation(async (id) => (
      id === nextSummary.id ? nextSelection : selection
    ));
    vi.spyOn(api.horoshopPhotos, 'activeBatch').mockResolvedValue(null);
    const removeSelection = vi.spyOn(api.horoshopPhotos, 'removeSelection').mockResolvedValue(undefined);

    renderPage();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Поточна вибірка товарів' })).toHaveTextContent('Нові смартфони · 2'));
    expect(await screen.findByText('Смартфон Example One')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Видалити' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Видалити вибірку' }));

    await waitFor(() => expect(removeSelection).toHaveBeenCalledWith(summary.id));
    expect(screen.getByRole('button', { name: 'Поточна вибірка товарів' })).toHaveTextContent('Інша вибірка · 1');
  });
});
