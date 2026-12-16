import { useMemo, useState } from 'react';
import { useGame } from '../game';
import { STAGES, productById } from '../engine/config';
import { addRule, deleteRule, fmt, forecastOf, notify, ruleNeed, ruleTargets, updateRule } from '../engine/engine';
import type { Rule } from '../engine/types';
import { Pager, storeName } from './common';

const blank: Omit<Rule, 'id'> = { enabled: true, storeId: 's1', productId: 'all', mode: 'fixed', threshold: 5, orderQty: 20, triggerDays: 1, coverDays: 3 };

export function AutomationTab({ openOp }: { openOp: (id: number) => void }) {
  const { game, act } = useGame();
  const [form, setForm] = useState<Omit<Rule, 'id'>>({ ...blank, storeId: game.stores[0].id });
  const [page, setPage] = useState(0);
  const [onlyRule, setOnlyRule] = useState('all');
  const max = STAGES[game.stage].maxRules;
  const productIds = Object.keys(game.stores[game.stores.length - 1].stock);

  const log = useMemo(() => game.automationLog.filter((e) => onlyRule === 'all' || e.ruleId === onlyRule).reverse(), [game.automationLog, onlyRule]);
  const pages = Math.max(1, Math.ceil(log.length / 30));

  return (
    <div className="auto">
      <div className="card">
        <div className="card-title">⚙️ Правила автозаказа <span className="muted small">({game.rules.length} из {max} на этапе «{STAGES[game.stage].label}»)</span></div>
        <p className="small muted">
          Правила проверяются каждое утро при открытии дня, до прихода покупателей. Утренние закупки входят в «Потрачено сегодня». Если правило срабатывает, создаётся операция «Поставка» с пометкой ⚙️.
          Если денег не хватает, заказывается столько, сколько можно оплатить; если не хватает даже на 1 шт., заказ пропускается и это видно в журнале ниже.
          Одна позиция заказывается не больше одного раза за утро (выигрывает правило выше в списке).
        </p>
        {game.rules.length === 0 && <div className="hint-box">Правил пока нет. Добавьте первое — например, «если воды меньше 5 шт., заказать 20».</div>}
        <div className="rules">
          {game.rules.map((r) => (
            <RuleCard key={r.id} rule={r} />
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-title">➕ Новое правило</div>
        <RuleFields value={form} onChange={setForm} productIds={productIds} />
        <button
          className="btn primary"
          disabled={game.rules.length >= max}
          onClick={() =>
            act((d) => {
              const r = addRule(d, form);
              if (!r.ok) notify(d, 'error', r.error!);
            })
          }
        >
          Добавить правило
        </button>
        {game.rules.length >= max && <span className="small muted"> Лимит этапа. Больше правил откроется после расширения.</span>}
      </div>

      <div className="card">
        <div className="card-title">📜 Когда автоматизация сработала и что изменила</div>
        <div className="filters">
          <select value={onlyRule} onChange={(e) => { setOnlyRule(e.target.value); setPage(0); }}>
            <option value="all">Все правила</option>
            {[...new Set(game.automationLog.map((e) => e.ruleId))].map((id) => <option key={id}>{id}</option>)}
          </select>
          <span className="small muted">Всего срабатываний: {log.length}</span>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>День</th><th>Правило</th><th>Точка</th><th>Товар</th><th className="num">Остаток</th><th className="num">Нужно</th><th className="num">Заказано</th><th>Статус</th><th>Почему</th><th>Операция</th>
              </tr>
            </thead>
            <tbody>
              {log.slice(page * 30, page * 30 + 30).map((e) => {
                const p = productById(e.productId);
                return (
                  <tr key={e.id} className={e.status === 'skipped' ? 'row-bad' : e.status === 'partial' ? 'row-warn' : ''}>
                    <td>{e.day}</td>
                    <td><span className="badge auto">{e.ruleId}</span></td>
                    <td className="small">{storeName(game.stores, e.storeId)}</td>
                    <td>{p.emoji} {p.name}</td>
                    <td className="num">{e.stockBefore} → <b>{e.stockBefore + e.ordered}</b></td>
                    <td className="num">{e.wanted}</td>
                    <td className="num">{e.ordered}</td>
                    <td>{e.status === 'ok' ? '✅ заказано' : e.status === 'partial' ? '⚠️ частично' : '⛔ пропущено'}</td>
                    <td className="small">{e.reason}</td>
                    <td>{e.opId ? <button className="link" onClick={() => openOp(e.opId!)}>#{e.opId}</button> : '—'}</td>
                  </tr>
                );
              })}
              {log.length === 0 && <tr><td colSpan={10} className="muted center">Правила ещё не срабатывали</td></tr>}
            </tbody>
          </table>
        </div>
        <Pager page={page} pages={pages} onPage={setPage} />
      </div>
    </div>
  );
}

function RuleCard({ rule }: { rule: Rule }) {
  const { game, act } = useGame();
  // Предпросмотр: что правило сделает при следующем открытии дня при текущих остатках
  const preview = ruleTargets(game, rule)
    .map(({ store, productId }) => ({ store, productId, need: ruleNeed(game, rule, store, productId) }))
    .filter((x) => x.need.trigger);
  const fired = game.automationLog.filter((e) => e.ruleId === rule.id);
  const spent = fired.reduce((a, e) => a + (e.opId ? -(game.ops[e.opId - 1]?.amount ?? 0) : 0), 0);
  return (
    <div className={`rule ${rule.enabled ? '' : 'off'}`}>
      <div className="rule-head">
        <span className="badge auto">{rule.id}</span>
        <b>{describeRule(rule, game.stores)}</b>
        <label className="check">
          <input type="checkbox" checked={rule.enabled} onChange={(e) => act((d) => updateRule(d, rule.id, { enabled: e.target.checked }))} /> включено
        </label>
        <button className="link bad-text" onClick={() => act((d) => deleteRule(d, rule.id))}>удалить</button>
      </div>
      <RuleFields value={rule} onChange={(v) => act((d) => updateRule(d, rule.id, v))} productIds={Object.keys(game.stores[game.stores.length - 1].stock)} />
      <div className="small muted">
        Сработало {fired.length} раз, потрачено {fmt(spent)}.{' '}
        {preview.length
          ? `Утром при открытии дня сработает для: ${preview.map((x) => `${productById(x.productId).emoji}×${x.need.wanted}`).join(', ')}`
          : 'При текущих остатках утром не сработает.'}
      </div>
    </div>
  );
}

export function describeRule(r: Omit<Rule, 'id'>, stores: { id: string; name: string }[]) {
  const what = r.productId === 'all' ? 'любого товара' : productById(r.productId).name;
  const where = r.storeId === 'all' ? 'во всех точках' : `в точке «${storeName(stores, r.storeId).replace(/[«»]/g, '')}»`;
  return r.mode === 'fixed'
    ? `Если ${what} ${where} меньше ${r.threshold} шт. → заказать ${r.orderQty} шт.`
    : `Если ${what} ${where} осталось меньше чем на ${r.triggerDays} дн. по прогнозу → дозаказать до запаса на ${r.coverDays} дн.`;
}

function RuleFields({ value, onChange, productIds }: { value: Omit<Rule, 'id'>; onChange: (v: Omit<Rule, 'id'>) => void; productIds: string[] }) {
  const { game } = useGame();
  const set = (patch: Partial<Rule>) => onChange({ ...value, ...patch });
  const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  return (
    <div className="rule-fields">
      <label className="field">
        <span>Точка</span>
        <select value={value.storeId} onChange={(e) => set({ storeId: e.target.value })}>
          {game.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          {game.stage === 'chain' && <option value="all">Все точки</option>}
        </select>
      </label>
      <label className="field">
        <span>Товар</span>
        <select value={value.productId} onChange={(e) => set({ productId: e.target.value })}>
          <option value="all">Любой товар</option>
          {productIds.map((id) => <option key={id} value={id}>{productById(id).emoji} {productById(id).name}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Режим</span>
        <select value={value.mode} onChange={(e) => set({ mode: e.target.value as Rule['mode'] })}>
          <option value="fixed">Фиксированный порог</option>
          <option value="forecast">По прогнозу спроса (адаптивный)</option>
        </select>
      </label>
      {value.mode === 'fixed' ? (
        <>
          <label className="field"><span>Если остаток меньше</span><input type="number" min={1} value={value.threshold} onChange={(e) => set({ threshold: num(e.target.value) })} /></label>
          <label className="field"><span>Заказать, шт</span><input type="number" min={1} value={value.orderQty} onChange={(e) => set({ orderQty: num(e.target.value) })} /></label>
        </>
      ) : (
        <>
          <label className="field"><span>Если запаса меньше, дней</span><input type="number" min={1} value={value.triggerDays} onChange={(e) => set({ triggerDays: num(e.target.value) })} /></label>
          <label className="field"><span>Дозаказать до, дней</span><input type="number" min={1} value={value.coverDays} onChange={(e) => set({ coverDays: num(e.target.value) })} /></label>
        </>
      )}
      {value.mode === 'forecast' && value.productId !== 'all' && value.storeId !== 'all' && (
        <span className="small muted">Сейчас прогноз: {forecastOf(game, value.storeId, value.productId).value.toFixed(1)} шт/день</span>
      )}
    </div>
  );
}
