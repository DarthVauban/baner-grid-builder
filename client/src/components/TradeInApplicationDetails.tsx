import type { tradeInApplicationDetails } from '../lib/trade-in-application';
import '../styles/trade-in-application.css';

type Details = NonNullable<ReturnType<typeof tradeInApplicationDetails>>;

export function TradeInApplicationDetails({ details, phone }: { details: Details; phone: string }) {
  const phoneGroups = details.mode === 'mixed' ? [
    { title: 'Телефони в обмін', phones: details.phones.filter(({ sale }) => !sale) },
    { title: 'Телефони на викуп', phones: details.phones.filter(({ sale }) => sale) }
  ] : [{
    title: details.mode === 'sale' ? 'Телефони на викуп' : 'Телефони на приймання', phones: details.phones
  }];
  return <div className="trade-in-application">
    <div className="trade-in-application__exchange">
      {phoneGroups.map(({ title, phones }) => <section key={title} aria-label={title}>
        <header className="trade-in-application__section-head">
          <h3>{title}</h3><span>{phones.length} iPhone</span>
        </header>
        <ul className="trade-in-application__phones">
          {phones.map(({ field, data }) => <li key={field.id}>
            <div>
              <strong>{data?.model || field.label}</strong>
              <p>{data?.details || field.optionLabel || field.value || 'Не вказано'}</p>
            </div>
            {data && <span className="trade-in-application__price">{data.estimate}</span>}
          </li>)}
        </ul>
      </section>)}
      {details.products.length > 0 && <section>
        <header className="trade-in-application__section-head">
          <h3>Товари до видачі</h3><span>Позицій · {details.products.length}</span>
        </header>
        <table className="trade-in-application__products" role="table" aria-label="Товари до видачі">
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">Товар</th><th scope="col" role="columnheader">К-сть</th>
              <th scope="col" role="columnheader">Ціна за од.</th><th scope="col" role="columnheader">Сума</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {details.products.map(({ field, data }) => data
              ? <tr key={field.id} role="row">
                <th scope="row" role="rowheader">
                  <strong>{data.title}</strong>
                  {data.sku && <small>Арт. {data.sku}</small>}
                </th>
                <td role="cell" data-label="К-сть">{data.quantity}</td>
                <td role="cell" data-label="Ціна за од.">{data.price}</td>
                <td role="cell" data-label="Сума" className="trade-in-application__price">{data.total}</td>
              </tr>
              : <tr key={field.id} role="row">
                <th scope="row" role="rowheader" colSpan={4}>
                  <strong>{field.label}</strong><small>{field.optionLabel || field.value || 'Не вказано'}</small>
                </th>
              </tr>)}
          </tbody>
        </table>
      </section>}
      <section className="trade-in-application__customer-comment">
        <h3>Коментар клієнта</h3>
        <p>{details.read('comment') || 'Без коментаря'}</p>
      </section>
    </div>
    <aside className="trade-in-application__sidebar" aria-label="Розрахунок і контакти">
      {details.mode !== 'sale' && <section className="trade-in-application__calculation">
        <h3>{details.mode === 'mixed' ? 'Розрахунок обміну' : 'Розрахунок'}</h3>
        <dl>
          <div><dt>Вартість товарів</dt><dd>{details.read('itemsTotal') || '—'}</dd></div>
          <div><dt>{details.mode === 'mixed' ? 'Оцінка для обміну' : 'Оцінка iPhone'}</dt><dd>{details.read('estimate') || '—'}</dd></div>
          <div><dt>Залишок оцінки</dt><dd>{details.read('remaining') || '—'}</dd></div>
          <div className="trade-in-application__surcharge">
            <dt>Попередня доплата</dt><dd>{details.read('surcharge') || '—'}</dd>
          </div>
        </dl>
        <p>Суму уточнять після огляду в магазині.</p>
      </section>}
      {details.mode !== 'exchange' && <section className="trade-in-application__calculation">
        <h3>Розрахунок викупу</h3>
        <dl><div className="trade-in-application__surcharge">
          <dt>Попередня сума викупу</dt><dd>{details.read('payout') || '—'}</dd>
        </div></dl>
        {details.mode === 'sale' && <p>Суму уточнять після огляду в магазині.</p>}
      </section>}
      <section className="trade-in-application__contact">
        <h3>Контакт і відділення</h3>
        <dl>
          <div><dt>Телефон</dt><dd>{phone ? <a href={`tel:${phone}`}>{phone}</a> : 'Не вказано'}</dd></div>
          <div><dt>Магазин</dt><dd>{details.read('store') || 'Не вказано'}</dd></div>
        </dl>
      </section>
    </aside>
  </div>;
}
