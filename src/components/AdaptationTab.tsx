import { useState } from 'react';
import { useGame } from '../game';
import { ADAPTATION_DEFAULTS, productById } from '../engine/config';
import { forecastOf, resetAdaptation, setAdaptationParams } from '../engine/engine';
import { StoreSwitcher, storeName } from './common';

export function AdaptationTab() {
  const { game, act } = useGame();
  const a = game.adaptation;
  const [storeId, setStoreId] = useState(game.stores[0].id);
  const store = game.stores.find((s) => s.id === storeId) ?? game.stores[0];
  const [alpha, setAlpha] = useState(a.alpha);
  const [prior, setPrior] = useState(a.prior);
  const recent = a.history.slice(-40).reverse();
  const usedByRules = game.rules.filter((r) => r.mode === 'forecast' && r.enabled);

  return (
    <div className="adapt">
      <div className="card">
        <div className="card-title">🧠 Что адаптируется: прогноз спроса по каждому товару в каждой точке</div>
        <div className="explain">
          <div>
            <b>Сигнал.</b> В конце дня система смотрит, сколько штук каждого товара хотели купить: <i>продано + не хватило на полке</i>.
            Отказы из-за высокой цены не учитываются: прогноз считается для текущей цены.
          </div>
          <div>
            <b>Правило изменения.</b> Экспоненциальное сглаживание: <code>прогноз = прогноз + α × (спрос за день − прогноз)</code>. Сейчас α = {a.alpha}, начальный прогноз = {a.prior} шт/день.
          </div>
          <div>
            <b>На что влияет.</b> Правила автозаказа в режиме «по прогнозу» ({usedByRules.length ? usedByRules.map((r) => r.id).join(', ') : 'сейчас таких нет'}),
            подсказка «по прогнозу» в окне закупки и подсветка «мало товара» на полке. Уже проведённые операции не меняются никогда.
          </div>
        </div>
      </div>

      <div className="adapt-cols">
        <div className="card">
          <div className="card-head">
            <div className="card-title">📈 Текущие прогнозы</div>
            <StoreSwitcher value={store.id} onChange={setStoreId} />
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Товар</th><th className="num">Начальный</th><th className="num">Сейчас</th><th>Изменение</th><th className="num">Дней данных</th><th className="num">Последний день: продано / не хватило</th></tr>
              </thead>
              <tbody>
                {Object.keys(store.stock).map((pid) => {
                  const p = productById(pid);
                  const f = forecastOf(game, store.id, pid);
                  const last = [...a.history].reverse().find((h) => h.storeId === store.id && h.productId === pid);
                  const diff = f.value - a.prior;
                  const w = Math.min(100, (f.value / Math.max(1, maxForecast(game, store.id))) * 100);
                  return (
                    <tr key={pid}>
                      <td>{p.emoji} {p.name}</td>
                      <td className="num muted">{a.prior.toFixed(1)}</td>
                      <td className="num"><b>{f.value.toFixed(1)}</b></td>
                      <td>
                        <div className="fbar"><i style={{ width: `${w}%` }} /></div>
                        <span className={`small ${diff > 0 ? 'good-text' : diff < 0 ? 'bad-text' : 'muted'}`}>{diff > 0 ? '+' : ''}{diff.toFixed(1)}</span>
                      </td>
                      <td className="num">{f.days}</td>
                      <td className="num">{last ? `${last.sold} / ${last.lost}` : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-title">🎛️ Параметры</div>
          <label className="field">
            <span>α — скорость обучения: {alpha.toFixed(2)}</span>
            <input type="range" min={0.05} max={0.9} step={0.05} value={alpha} onChange={(e) => setAlpha(Number(e.target.value))} />
            <span className="small muted">Больше — быстрее реагирует на новые дни, но сильнее «дёргается» от случайностей.</span>
          </label>
          <label className="field">
            <span>Начальный прогноз, шт/день</span>
            <input type="number" min={0} step={0.5} value={prior} onChange={(e) => setPrior(Number(e.target.value))} />
            <span className="small muted">Используется для товаров без данных (новый товар, новая точка, после сброса).</span>
          </label>
          <button className="btn primary" disabled={alpha === a.alpha && prior === a.prior} onClick={() => act((d) => setAdaptationParams(d, alpha, prior))}>
            Сохранить параметры
          </button>
          <div className="divider" />
          <button
            className="btn danger wide"
            onClick={() => {
              if (confirm('Сбросить адаптацию? Прогнозы и параметры вернутся к начальным. Журнал операций не изменится.')) {
                act((d) => resetAdaptation(d));
                setAlpha(ADAPTATION_DEFAULTS.alpha);
                setPrior(ADAPTATION_DEFAULTS.prior);
              }
            }}
          >
            ↺ Сбросить адаптацию
          </button>
          <p className="small muted">Параметры и прогнозы хранятся вместе с сохранением игры (localStorage, ключ <code>kiosk-to-chain:save</code>, поле <code>adaptation</code>).</p>
        </div>
      </div>

      <div className="card">
        <div className="card-title">🧾 Какие данные изменили поведение (последние обновления)</div>
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr><th>День</th><th>Точка</th><th>Товар</th><th className="num">Продано</th><th className="num">Не хватило</th><th className="num">Спрос</th><th className="num">Прогноз</th></tr>
            </thead>
            <tbody>
              {recent.map((h, i) => {
                const p = productById(h.productId);
                return (
                  <tr key={i}>
                    <td>{h.day}</td>
                    <td className="small">{storeName(game.stores, h.storeId)}</td>
                    <td>{p.emoji} {p.name}</td>
                    <td className="num">{h.sold}</td>
                    <td className={`num ${h.lost ? 'bad-text' : ''}`}>{h.lost}</td>
                    <td className="num">{h.sold + h.lost}</td>
                    <td className="num">{h.before.toFixed(1)} → <b>{h.after.toFixed(1)}</b></td>
                  </tr>
                );
              })}
              {recent.length === 0 && <tr><td colSpan={7} className="muted center">Данных пока нет — проведите хотя бы один день</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function maxForecast(game: ReturnType<typeof useGame>['game'], storeId: string) {
  const st = game.stores.find((s) => s.id === storeId)!;
  return Math.max(...Object.keys(st.stock).map((pid) => forecastOf(game, storeId, pid).value), 1);
}
