import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../toast/ToastContext';
import type { ApplicationRecord } from '../types/application';
import { ApplicationDetailsModal } from './ApplicationDetailsModal';

const application: ApplicationRecord = {
  id: 'application-1',
  number: '00001',
  status: 'new',
  statusLabel: 'Нова',
  formId: 'form-1',
  formPublicId: 'public-form-1',
  formName: 'Оформлення кредитів',
  sourceUrl: '',
  canonicalUrl: '',
  pageTitle: '',
  referrer: '',
  utm: {},
  source: 'public_form',
  campaignId: null,
  campaignPublicId: null,
  campaignName: '',
  version: 1,
  lastChangedBy: null,
  assignedManager: null,
  customer: {
    firstName: 'Михайло',
    lastName: 'Кошляков',
    phone: '+380 (50) 807-95-14',
    bankValue: 'pumb',
    bankLabel: 'ПУМБ'
  },
  values: [
    {
      id: 'value-1',
      fieldId: 'field-1',
      key: 'patronymic',
      label: 'По батькові',
      type: 'text',
      systemFieldType: null,
      showInSummary: true,
      value: 'Юрійович',
      optionLabel: '',
      sortOrder: 10
    },
    {
      id: 'value-2',
      fieldId: 'field-2',
      key: 'payments',
      label: 'Кількість платежів',
      type: 'number',
      systemFieldType: null,
      showInSummary: false,
      value: '6',
      optionLabel: '',
      sortOrder: 20
    }
  ],
  product: null,
  history: [],
  comments: [],
  createdAt: '2026-07-22T08:32:00.000Z',
  updatedAt: '2026-07-22T08:50:00.000Z'
};

describe('ApplicationDetailsModal answer placement', () => {
  it('moves marked answers into the primary information grid without duplicating them', () => {
    const { container } = render(
      <ToastProvider>
        <ApplicationDetailsModal
          application={application}
          onClose={vi.fn()}
          onShare={vi.fn()}
          onStatus={vi.fn()}
          onClaim={vi.fn()}
          onComment={vi.fn()}
        />
      </ToastProvider>
    );

    const primaryGrid = container.querySelector('.task-details-grid');
    expect(primaryGrid).not.toBeNull();
    expect(within(primaryGrid as HTMLElement).getByText('По батькові')).toBeInTheDocument();
    expect(within(primaryGrid as HTMLElement).getByText('Юрійович')).toBeInTheDocument();

    const additionalHeading = screen.getByRole('heading', { name: /Додаткові відповіді 1/ });
    const additionalSection = additionalHeading.closest('section');
    expect(additionalSection).not.toBeNull();
    expect(within(additionalSection as HTMLElement).getByText('Кількість платежів')).toBeInTheDocument();
    expect(within(additionalSection as HTMLElement).queryByText('По батькові')).not.toBeInTheDocument();
  });

  it('groups workflow answers by the saved step snapshot', () => {
    const workflowApplication: ApplicationRecord = {
      ...application,
      source: 'trade_in',
      formName: 'Trade-in — основна форма',
      values: [
        {
          ...application.values[0],
          id: 'workflow-value-1',
          key: 'category',
          label: 'Категорія',
          value: 'laptop',
          optionLabel: 'Ноутбук',
          showInSummary: true,
          stepId: 'step-category',
          stepTitle: 'Що будемо оцінювати?',
          stepDescription: 'Оберіть категорію пристрою.',
          stepSortOrder: 0,
          sortOrder: 0
        },
        {
          ...application.values[1],
          id: 'workflow-value-2',
          key: 'charger',
          label: 'Є зарядка?',
          value: 'yes',
          optionLabel: 'Так',
          stepId: 'step-condition',
          stepTitle: 'Стан і комплектація ноутбука',
          stepDescription: 'Перевірте комплектацію.',
          stepSortOrder: 1,
          sortOrder: 1
        }
      ]
    };

    const { container } = render(
      <ToastProvider>
        <ApplicationDetailsModal
          application={workflowApplication}
          onClose={vi.fn()}
          onShare={vi.fn()}
          onStatus={vi.fn()}
          onClaim={vi.fn()}
          onComment={vi.fn()}
        />
      </ToastProvider>
    );

    const workflowSection = container.querySelector('.application-workflow-answers');
    expect(workflowSection).not.toBeNull();
    expect(within(workflowSection as HTMLElement).getByText('Що будемо оцінювати?')).toBeInTheDocument();
    expect(within(workflowSection as HTMLElement).getByText('Стан і комплектація ноутбука')).toBeInTheDocument();
    expect(within(workflowSection as HTMLElement).getByText('Ноутбук')).toBeInTheDocument();
    expect(within(workflowSection as HTMLElement).getByText('Так')).toBeInTheDocument();
    const tables = within(workflowSection as HTMLElement).getAllByRole('table');
    expect(tables).toHaveLength(2);
    expect(within(tables[0]).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Відповідь', 'Питання']);
    expect(within(tables[0]).getAllByRole('cell')[0]).toHaveTextContent('Ноутбук');
    expect(within(tables[0]).getByRole('rowheader')).toHaveTextContent('Категорія');
    const primaryGrid = container.querySelector('.task-details-grid');
    expect(primaryGrid).not.toBeNull();
    expect(within(primaryGrid as HTMLElement).getByText('Категорія')).toBeInTheDocument();
    expect(within(primaryGrid as HTMLElement).queryByText('Є зарядка?')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Додаткові відповіді/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Товари до видачі' })).not.toBeInTheDocument();
  });

  it.each(['trade_in', 'trade_in_demo'])('opens calculator snapshots in a structured view for %s', (source) => {
    const calculatorApplication: ApplicationRecord = {
      ...application,
      source,
      formId: null,
      formName: 'Trade-in — калькулятор',
      values: [
        ['trade_in_phone_1', 'Здає iPhone №1', 'iPhone Air · 512 ГБ · Light Gold · ідеальний стан · eSIM · 34\u00a0500 ₴'],
        ['trade_in_phone_2', 'Здає iPhone №2', 'iPhone 12 Pro · 512 ГБ · з дефектами · фізична SIM · 6 000 ₴'],
        ['trade_in_product_1', 'Товар №1', 'Кабель · White · арт. SKU-1 · 2 × 249,50 ₴'],
        ['trade_in_product_2', 'Товар №2', 'Назва зі старого запису без ціни'],
        ['trade_in_store', 'Магазин', 'Горохів · вул. Луцька, 27-А'],
        ['trade_in_store_id', 'Ідентифікатор магазину', 'store-1'],
        ['trade_in_value', 'Попередня оцінка', '40 500 ₴'],
        ['trade_in_items_sum', 'Вартість товарів', '75 882 ₴'],
        ['trade_in_surcharge', 'Попередня доплата', '35 382 ₴'],
        ['trade_in_remaining', 'Залишок оцінки', '0 ₴'],
        ['trade_in_comment', 'Коментар', 'Передзвоніть після 16:00.']
      ].map(([key, label, value], sortOrder) => ({
        id: key, fieldId: null, key, label, value, sortOrder, systemFieldType: null, type: 'text',
        showInSummary: key !== 'trade_in_store_id', optionLabel: ''
      }))
    };
    const claim = vi.fn();
    const share = vi.fn();
    render(<ToastProvider>
      <ApplicationDetailsModal application={calculatorApplication} onClose={vi.fn()} onShare={share}
        onStatus={vi.fn()} onClaim={claim} onComment={vi.fn()} />
    </ToastProvider>);

    expect(screen.getByText('iPhone Air')).toBeVisible();
    expect(screen.getByText('512 ГБ · Light Gold · ідеальний стан · eSIM')).toBeVisible();
    expect(screen.getByText('512 ГБ · з дефектами · фізична SIM')).toBeVisible();
    const products = within(screen.getByRole('table', { name: 'Товари до видачі' }));
    const row = within(products.getByRole('row', { name: /Кабель/ }));
    expect(row.getByRole('rowheader')).toHaveTextContent('Кабель · White');
    expect(row.getByText('Арт. SKU-1')).toBeVisible();
    expect(row.getByRole('cell', { name: '2' })).toBeVisible();
    expect(row.getByRole('cell', { name: /249,50\s+₴/ })).toBeVisible();
    expect(row.getByRole('cell', { name: /499\s+₴/ })).toBeVisible();
    expect(products.getByText('Назва зі старого запису без ціни')).toBeVisible();

    const sidebar = within(screen.getByRole('complementary', { name: 'Розрахунок і контакти' }));
    expect(sidebar.getByText('75 882 ₴')).toBeVisible();
    expect(sidebar.getByText('35 382 ₴')).toBeVisible();
    expect(sidebar.getByText('0 ₴')).toBeVisible();
    expect(sidebar.getByText('Горохів · вул. Луцька, 27-А')).toBeVisible();
    expect(sidebar.getByRole('link', { name: application.customer.phone })).toHaveAttribute('href', `tel:${application.customer.phone}`);
    expect(screen.getByText('Передзвоніть після 16:00.')).toBeVisible();
    expect(screen.getAllByText('35 382 ₴')).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: /Додаткові відповіді/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Взяти в роботу' }));
    fireEvent.click(screen.getByRole('button', { name: 'Поділитися' }));
    expect(claim).toHaveBeenCalledWith(calculatorApplication);
    expect(share).toHaveBeenCalledWith(calculatorApplication);
  });

  it('labels a buyback application and shows its payout without a purchase table', () => {
    const saleApplication: ApplicationRecord = {
      ...application,
      source: 'trade_in',
      values: [
        ['trade_in_mode', 'Тип заявки', 'sale'],
        ['trade_in_phone_1', 'Здає iPhone №1', 'iPhone Air · 512 ГБ · ідеальний стан · eSIM · 34 500 ₴'],
        ['trade_in_payout', 'Попередня сума викупу', '34 500 ₴']
      ].map(([key, label, value], sortOrder) => ({
        id: key, fieldId: null, key, label, value, sortOrder, systemFieldType: null, type: 'text',
        showInSummary: true, optionLabel: key === 'trade_in_mode' ? 'Викуп б/в iPhone' : ''
      }))
    };
    render(<ToastProvider>
      <ApplicationDetailsModal application={saleApplication} onClose={vi.fn()} onShare={vi.fn()}
        onStatus={vi.fn()} onClaim={vi.fn()} onComment={vi.fn()} />
    </ToastProvider>);
    expect(screen.getByText('Викуп б/в iPhone')).toBeVisible();
    expect(screen.getByText('iPhone Air')).toBeVisible();
    expect(screen.queryByRole('table', { name: 'Товари до видачі' })).not.toBeInTheDocument();
    const sidebar = within(screen.getByRole('complementary', { name: 'Розрахунок і контакти' }));
    expect(sidebar.getByText('Попередня сума викупу')).toBeVisible();
    expect(sidebar.getByText('34 500 ₴')).toBeVisible();
    expect(sidebar.queryByText('Попередня доплата')).not.toBeInTheDocument();
  });

  it('shows both phone groups and their own amounts in a single mixed application', () => {
    const mixedApplication: ApplicationRecord = {
      ...application,
      source: 'trade_in',
      values: [
        ['trade_in_mode', 'Тип заявки', 'mixed'],
        ['trade_in_phone_1', 'Обмін · iPhone №1', 'iPhone 17 · 512 ГБ · ідеальний стан · фізична SIM · 36 000 ₴'],
        ['trade_in_phone_action_1', 'Дія для iPhone №1', 'exchange'],
        ['trade_in_phone_2', 'Викуп · iPhone №2', 'iPhone 18 Pro Max · 2 ТБ · з дефектами · eSIM · 84 500 ₴'],
        ['trade_in_phone_action_2', 'Дія для iPhone №2', 'sale'],
        ['trade_in_product_1', 'Товар №1', 'Смартфон · арт. SKU · 1 × 40 000 ₴'],
        ['trade_in_items_sum', 'Вартість товарів', '40 000 ₴'],
        ['trade_in_value', 'Оцінка для обміну', '36 000 ₴'],
        ['trade_in_surcharge', 'Попередня доплата', '4 000 ₴'],
        ['trade_in_payout', 'Попередня сума викупу', '84 500 ₴']
      ].map(([key, label, value], sortOrder) => ({
        id: key, fieldId: null, key, label, value, sortOrder, systemFieldType: null, type: 'text',
        showInSummary: true, optionLabel: ''
      }))
    };
    render(<ToastProvider>
      <ApplicationDetailsModal application={mixedApplication} onClose={vi.fn()} onShare={vi.fn()}
        onStatus={vi.fn()} onClaim={vi.fn()} onComment={vi.fn()} />
    </ToastProvider>);
    expect(screen.getByText('Обмін і викуп iPhone')).toBeVisible();
    const exchange = within(screen.getByRole('region', { name: 'Телефони в обмін' }));
    const buyback = within(screen.getByRole('region', { name: 'Телефони на викуп' }));
    expect(exchange.getByText('iPhone 17')).toBeVisible();
    expect(exchange.queryByText('iPhone 18 Pro Max')).not.toBeInTheDocument();
    expect(buyback.getByText('iPhone 18 Pro Max')).toBeVisible();
    expect(buyback.queryByText('iPhone 17')).not.toBeInTheDocument();
    const sidebar = within(screen.getByRole('complementary', { name: 'Розрахунок і контакти' }));
    expect(sidebar.getByText('36 000 ₴')).toBeVisible();
    expect(sidebar.getByText('4 000 ₴')).toBeVisible();
    expect(sidebar.getByText('84 500 ₴')).toBeVisible();
  });

  it('does not duplicate system fields in the primary information grid', () => {
    const systemFieldApplication: ApplicationRecord = {
      ...application,
      values: [{
        ...application.values[0],
        id: 'first-name-value',
        label: 'Ваше імʼя',
        systemFieldType: 'first_name',
        showInSummary: true,
        value: 'Михайло'
      }]
    };
    const { container } = render(
      <ToastProvider>
        <ApplicationDetailsModal
          application={systemFieldApplication}
          onClose={vi.fn()}
          onShare={vi.fn()}
          onStatus={vi.fn()}
          onClaim={vi.fn()}
          onComment={vi.fn()}
        />
      </ToastProvider>
    );

    const primaryGrid = container.querySelector('.task-details-grid');
    expect(primaryGrid).not.toBeNull();
    expect(within(primaryGrid as HTMLElement).queryByText('Ваше імʼя')).not.toBeInTheDocument();
    expect(within(primaryGrid as HTMLElement).getByText('Михайло Кошляков')).toBeInTheDocument();
    expect(within(primaryGrid as HTMLElement).queryByText('Михайло')).not.toBeInTheDocument();
  });
});
