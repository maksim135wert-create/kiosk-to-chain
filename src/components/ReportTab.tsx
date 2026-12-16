import { useMemo, useState } from 'react';
import { useGame } from '../game';
import { productById } from '../engine/config';
import { fmt } from '../engine/engine';
import { cashAtStartOfDay, filterOps, periodTotals, reconcile } from '../engine/reports';
import { StoreSwitcher } from './common';

export function ReportTab() {
  const { game } = useGame();
  const lastClosed = Math.max(1, game.day - (game.dayState.inProgress ? 0 : 1));
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(lastClosed);
  const [store, setStore] = useState('all');
  const [checks, setChecks] = useState<ReturnType<typeof reconcile> | null>(null);

  const ops = useMemo(
    () => filterOps(game.ops, { dayFrom: from, dayTo: to, storeId: store }, (id) => productById(id).name),
    [game.ops, from, to, store],
  );
  const t = periodTotals(ops);
  const cashStart = cashAtStartOfDay(game.ops, from);
  const cashEndLedger = cashAtStartOfDay(game.ops, to + 1);
  const days = game.daySummaries.filter((d) => d.day >= from && d.day <= to).slice(-30).reverse();

  return (
    <div className="report">
      <div className="card">
        <div className="filters">
          <StoreSwitcher value={store} onChange={setStore} allowAll />
          <span className="row-tight">
            Период: день
            <input className="day-input" type="number" min={1} value={from} onChange={(e) => setFrom(Math.max(1, Number(e.target.value)))} />
            —
            <input className="day-input" type="number" min={from} value={to} onChange={(e) => setTo(Math.max(from, Number(e.target.value)))} />
          </span>
          <button className="btn small" onClick={() => { setFrom(1); setTo(game.day); }}>Вся игра</button>
          <button className="btn small" onClick={() => { setFrom(Math.max(1, lastClosed - 6)); setTo(lastClosed); }}>7 дней</button>
          <button className="btn small" onClick={() => { setFrom(lastClosed); setTo(lastClosed); }}>Последний день</button>
        </div>

        <div className="pl-grid">
          <Stat label="Выручка" value={t.revenue} note={`${t.unitsSold} шт продано`} />
          <Stat label="Себестоимость проданного" value={-t.cogs} note="по средней цене закупки" />
          <Stat label="Валовая прибыль" value={t.grossProfit} strong />
          <Stat label="Аренда" value={-t.rent} />
          <Stat label="Зарплата" value={-t.salary} />
          <Stat label="Результат периода" value={t.result} strong big />
        </div>
        <p className="small muted">
          <b>Результат</b> = выручка − себестоимость проданного − аренда − зарплата. Закупки в результат не входят: они превращают деньги в товар на полке, а в расход попадают
          тогда, когда товар продан (как себестоимость). Вложения в расширение и деньги, которые забрал владелец, показаны отдельно ниже — это не расходы магазина.
        </p>
      </div>

      <div className="report-cols">
        <div className="card">
          <div className="card-title">💵 Движение кассы {store !== 'all' && <span className="muted small">(только операции этой точки)</span>}</div>
          <table className="table compact">
            <tbody>
              {store === 'all' && <Row label={`Касса на начало дня ${from}`} v={cashStart} bold />}
              <Row label="Стартовый капитал и вложения владельца" v={t.capital} />
              <Row label="Выручка от продаж" v={t.revenue} />
              <Row label="Закупки (поставки)" v={-t.purchases} />
              <Row label="Аренда и зарплата" v={-(t.rent + t.salary)} />
              <Row label="Вложения в расширение" v={-t.investment} />
              <Row label="Забрал владелец" v={-t.withdrawals} owner />
              <Row label="Изменение кассы за период" v={t.cashFlow} bold />
              {store === 'all' && <Row label={`Касса на конец дня ${to}`} v={cashStart + t.cashFlow} bold />}
            </tbody>
          </table>
          {store === 'all' && (
            <div className={`check-line ${Math.abs(cashStart + t.cashFlow - cashEndLedger) < 0.01 ? 'ok' : 'bad'}`}>
              {Math.abs(cashStart + t.cashFlow - cashEndLedger) < 0.01 ? '✅' : '❌'} Совпадает с кассой после последней операции периода по журналу: {fmt(cashEndLedger)}
            </div>
          )}
          <div className="owner-box">
            👛 Кошелёк владельца (всего): <b>{fmt(game.ownerWallet)}</b> — эти деньги не входят в кассу бизнеса.
          </div>
        </div>

        <div className="card">
          <div className="card-title">🔍 Сверка итогов с журналом</div>
          <p className="small muted">
            Кнопка пересчитывает деньги, остатки и выручку заново из {game.ops.length.toLocaleString('ru-RU')} операций и сравнивает с текущим состоянием игры.
          </p>
          <button className="btn primary" onClick={() => setChecks(reconcile(game))}>Сверить сейчас</button>
          {checks && (
            <ul className="checks">
              {checks.map((c) => (
                <li key={c.label} className={c.ok ? 'ok' : 'bad'}>
                  <span>{c.ok ? '✅' : '❌'} {c.label}</span>
                  <span className="muted small">журнал: {c.expected} · игра: {c.actual}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-title">📅 По дням {days.length === 30 && <span className="muted small">(последние 30 в периоде)</span>}</div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>День</th>
                <th className="num">Покупатели</th>
                <th className="num">Купили</th>
                <th className="num">Не хватило, шт</th>
                <th className="num">Выручка</th>
                <th className="num">Закупки</th>
                <th className="num">Аренда+ЗП</th>
                <th className="num">Автозаказов</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day}>
                  <td>{d.day}</td>
                  <td className="num">{d.customers}</td>
                  <td className="num">{d.served}</td>
                  <td className={`num ${d.lostNoStock ? 'bad-text' : ''}`}>{d.lostNoStock}</td>
                  <td className="num">{fmt(d.revenue)}</td>
                  <td className="num">{fmt(d.purchases)}</td>
                  <td className="num">{fmt(d.expenses)}</td>
                  <td className="num">{d.autoOrders}</td>
                </tr>
              ))}
              {days.length === 0 && <tr><td colSpan={8} className="muted center">Нет закрытых дней в периоде</td></tr>}
            </tbody>
          </table>
        </div>
        {store !== 'all' && <p className="small muted">Таблица по дням показывает весь бизнес.</p>}
      </div>
    </div>
  );
}

function Stat({ label, value, note, strong, big }: { label: string; value: number; note?: string; strong?: boolean; big?: boolean }) {
  return (
    <div className={`stat ${strong ? 'strong' : ''} ${big ? 'big' : ''}`}>
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${value < 0 ? 'bad-text' : ''}`}>{fmt(value)}</div>
      {note && <div className="muted small">{note}</div>}
    </div>
  );
}

function Row({ label, v, bold, owner }: { label: string; v: number; bold?: boolean; owner?: boolean }) {
  return (
    <tr className={bold ? 'bold' : owner ? 'owner-row' : ''}>
      <td>{label}</td>
      <td className="num">{fmt(v)}</td>
    </tr>
  );
}
