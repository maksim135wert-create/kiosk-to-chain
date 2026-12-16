import { useGame } from '../game';
import { productById } from '../engine/config';
import { fmt, priceDecisions, resetPricing, setPricingParams } from '../engine/engine';
import type { Store } from '../engine/types';
import { ConfirmButton } from './common';

/** Автоцены на главном экране: прогресс периода, кто сейчас лидер, что будет с ценой, последние изменения. */
export function PricingPanel({ store }: { store: Store }) {
  const { game, act } = useGame();
  const pr = game.pricing;
  const w = pr.window[store.id] ?? { days: 0, byProduct: {} };
  const left = Math.max(0, pr.periodDays - w.days);
  const preview = priceDecisions(game, store.id, w.byProduct)
    .filter((d) => d.sold > 0 || d.action !== 'keep')
    .sort((a, b) => b.sold - a.sold)
    .slice(0, 5);
  const changes = pr.log.filter((c) => c.storeId === store.id).slice(-5).reverse();
  const num = (v: string) => Number(v) || 0;

  return (
    <div className={`card pricing ${pr.enabled ? 'on' : ''}`}>
      <div className="card-head">
        <div className="card-title">💲 Автоцены</div>
        <label className="switch">
          <input type="checkbox" checked={pr.enabled} onChange={(e) => act((d) => setPricingParams(d, { enabled: e.target.checked }))} />
          <span>{pr.enabled ? 'включены' : 'выключены'}</span>
        </label>
      </div>
      <p className="small muted">
        Раз в {pr.periodDays} дн. лидерам продаж с редкими отказами «дорого» цена поднимается на {pr.stepPct}%. Если «дорого» говорят больше 40% желающих, цена
        снижается. Проведённые продажи не меняются.
      </p>

      <div className="pricing-body">
      <div>
      <div className="req">
        <div className="req-row">
          <span>Данные за период: {w.days} из {pr.periodDays} дн.</span>
          <b>{left ? `решение через ${left} дн.` : 'решение сегодня вечером'}</b>
        </div>
        <div className="bar"><div style={{ width: `${Math.min(100, (w.days / pr.periodDays) * 100)}%` }} /></div>
      </div>

      {preview.length > 0 ? (
        <table className="table compact pricing-table">
          <thead>
            <tr><th>Товар</th><th className="num">Продано</th><th className="num">«Дорого»</th><th>Если решать сейчас</th></tr>
          </thead>
          <tbody>
            {preview.map((d) => {
              const p = productById(d.productId);
              const cur = store.stock[d.productId].price;
              return (
                <tr key={d.productId} title={d.reason}>
                  <td>{p.emoji} {p.name} {d.leader && <span className="badge leader">лидер</span>}</td>
                  <td className="num">{d.sold}</td>
                  <td className={`num ${d.refusedPct > 40 ? 'bad-text' : ''}`}>{d.refusedPct}%</td>
                  <td className={d.action === 'raise' ? 'good-text' : d.action === 'lower' ? 'bad-text' : 'muted'}>
                    {d.action === 'keep' ? `${fmt(cur)}, без изменений` : `${fmt(cur)} → ${fmt(d.newPrice)}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <div className="small muted">Продаж в этом периоде пока нет — откройте день.</div>
      )}
      <div className="small muted">Наведите на строку, чтобы увидеть причину решения.</div>
      </div>
      <div>

      <details className="pricing-settings" open>
        <summary>Настройки</summary>
        <div className="rule-fields">
          <label className="field">
            <span>Ждать, дней</span>
            <input type="number" min={1} max={60} value={pr.periodDays} onChange={(e) => act((d) => setPricingParams(d, { periodDays: num(e.target.value) }))} />
          </label>
          <label className="field">
            <span>Шаг, %</span>
            <input type="number" min={1} max={30} value={pr.stepPct} onChange={(e) => act((d) => setPricingParams(d, { stepPct: num(e.target.value) }))} />
          </label>
          <label className="field">
            <span>Потолок, × закупки</span>
            <input type="number" min={1.3} max={5} step={0.1} value={pr.maxMarkup} onChange={(e) => act((d) => setPricingParams(d, { maxMarkup: num(e.target.value) }))} />
          </label>
        </div>
        <ConfirmButton
          className="btn small danger"
          label="↺ Сбросить автоцены"
          question="Начать период заново и очистить журнал изменений цен?"
          onConfirm={() => act((d) => resetPricing(d))}
        />
      </details>

      {changes.length > 0 && (
        <>
          <div className="card-subtitle">Последние изменения цен</div>
          <ul className="mini-ops">
            {changes.map((c) => {
              const p = productById(c.productId);
              return (
                <li key={c.id} title={c.reason}>
                  <span className="muted">д.{c.day}</span> {p.emoji} {p.name}
                  <b className={c.after > c.before ? 'good-text' : 'bad-text'}>
                    {fmt(c.before)} → {fmt(c.after)}
                  </b>
                </li>
              );
            })}
          </ul>
        </>
      )}
      </div>
      </div>
    </div>
  );
}
