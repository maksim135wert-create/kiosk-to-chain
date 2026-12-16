import { useEffect, useRef, useState } from 'react';
import { GameProvider, useGame } from './game';
import { STAGES } from './engine/config';
import { endDay, fmt, isBankrupt, processNextCustomer, spentOfDay, startDay } from './engine/engine';
import { clearSave, newGame } from './engine/storage';
import { StoreTab } from './components/StoreTab';
import { ProductsTab } from './components/ProductsTab';
import { OpsTab } from './components/OpsTab';
import { ReportTab } from './components/ReportTab';
import { AutomationTab } from './components/AutomationTab';
import { AdaptationTab } from './components/AdaptationTab';
import { GrowthTab } from './components/GrowthTab';
import { MoneyDialog, SimulateDialog } from './components/Dialogs';
import { Toasts } from './components/Toasts';
import { ConfirmButton } from './components/common';

export type TabId = 'store' | 'products' | 'ops' | 'report' | 'auto' | 'adapt' | 'growth';

const TABS: { id: TabId; label: string; icon: string }[] = [
  { id: 'store', label: 'Магазин', icon: '🏪' },
  { id: 'products', label: 'Товары', icon: '📦' },
  { id: 'ops', label: 'Операции', icon: '🧾' },
  { id: 'report', label: 'Отчёт и сверка', icon: '📊' },
  { id: 'auto', label: 'Автоматизация', icon: '⚙️' },
  { id: 'adapt', label: 'Адаптация', icon: '🧠' },
  { id: 'growth', label: 'Развитие', icon: '🚀' },
];

export default function App() {
  return (
    <GameProvider>
      <Shell />
    </GameProvider>
  );
}

function Shell() {
  const { game, act, replace, saveInfo } = useGame();
  const [tab, setTab] = useState<TabId>('store');
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [dialog, setDialog] = useState<null | 'sim' | 'money'>(null);
  const [opsFocus, setOpsFocus] = useState<number | null>(null);
  const ds = game.dayState;
  const stage = STAGES[game.stage];

  // Пошаговое обслуживание покупателей: день длится ~6 секунд при скорости ×1
  const doneRef = useRef(false);
  useEffect(() => {
    if (!running || !ds.inProgress) return;
    if (ds.idx >= ds.queue.length) {
      if (!doneRef.current) {
        doneRef.current = true;
        act((d) => endDay(d));
        setRunning(false);
      }
      return;
    }
    doneRef.current = false;
    const delay = Math.max(30, Math.min(450, 6000 / ds.queue.length)) / speed;
    const t = window.setTimeout(() => act((d) => void processNextCustomer(d)), delay);
    return () => window.clearTimeout(t);
  }, [running, ds.inProgress, ds.idx, ds.queue.length, speed, act]);

  const startOrResume = () => {
    if (!ds.inProgress) act((d) => startDay(d));
    setRunning(true);
  };
  const finishNow = () => {
    setRunning(false);
    act((d) => endDay(d));
  };
  const todayRevenue = Object.values(ds.stats).reduce((a, x) => a + x.revenue, 0);
  const lastDay = game.daySummaries[game.daySummaries.length - 1];
  const spentToday = spentOfDay(game, game.day);
  const spentYesterday = lastDay ? lastDay.purchases + lastDay.expenses : 0;
  const bankrupt = isBankrupt(game);

  const openOps = (opId: number) => {
    setOpsFocus(opId);
    setTab('ops');
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-emoji">{stage.emoji}</span>
          <div>
            <div className="brand-title">От ларька до сети</div>
            <div className="brand-sub">
              Этап: <b>{stage.label}</b> · точек: {game.stores.length}
            </div>
          </div>
        </div>

        <div className="kpis">
          <Kpi label="День" value={String(game.day)} hint={ds.inProgress ? `идёт · ${ds.idx}/${ds.queue.length}` : 'не начат'} />
          <Kpi label="Касса бизнеса" value={fmt(game.cash)} tone={game.cash < 0 ? 'bad' : 'main'} hint="деньги магазина(ов)" />
          <Kpi label="Выручка сегодня" value={fmt(ds.inProgress ? todayRevenue : 0)} hint={lastDay ? `вчера ${fmt(lastDay.revenue)}` : '—'} />
          <Kpi
            label="Потрачено сегодня"
            value={fmt(spentToday.total)}
            tone={spentToday.total > 0 ? 'spent' : undefined}
            hint={spentToday.total ? [spentToday.purchases && `товар ${fmt(spentToday.purchases)}`, spentToday.expenses && `аренда ${fmt(spentToday.expenses)}`].filter(Boolean).join(' + ') : lastDay ? `вчера ${fmt(spentYesterday)}` : '—'}
            title={`Закупки (вручную и по правилам): ${fmt(spentToday.purchases)}\nАренда и зарплата: ${fmt(spentToday.expenses)}\nВчера всего: ${fmt(spentYesterday)}\nВложения в расширение сюда не входят.`}
          />
          <Kpi label="Кошелёк владельца" value={fmt(game.ownerWallet)} tone="owner" hint="забрано себе, не в бизнесе" />
        </div>

        <div className="day-controls">
          {!running ? (
            <button className="btn primary big" onClick={startOrResume} disabled={bankrupt}>
              {ds.inProgress ? '▶ Продолжить день' : '☀️ Открыть день'}
            </button>
          ) : (
            <button className="btn big" onClick={() => setRunning(false)}>
              ⏸ Пауза
            </button>
          )}
          <div className="row-tight">
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Скорость">
              <option value={1}>×1</option>
              <option value={3}>×3</option>
              <option value={10}>×10</option>
            </select>
            <button className="btn" onClick={finishNow} disabled={!ds.inProgress} title="Обслужить всех оставшихся покупателей и закрыть день">
              ⏭ Закрыть день
            </button>
          </div>
          <div className="row-tight">
            <button className="btn" onClick={() => setDialog('sim')} disabled={running}>
              ⏩ Сгенерировать дни
            </button>
            <button className="btn owner" onClick={() => setDialog('money')}>
              💰 Деньги владельца
            </button>
          </div>
        </div>
        {ds.inProgress && (
          <div className="day-progress" aria-hidden>
            <div style={{ width: `${(ds.idx / Math.max(1, ds.queue.length)) * 100}%` }} />
          </div>
        )}
      </header>

      {bankrupt && (
        <div className="banner bad">
          <b>Банкротство.</b> Касса пуста или в минусе, полки пустые, а у владельца нет денег, чтобы спасти бизнес.
          <button
            className="btn"
            onClick={() => {
              clearSave();
              replace(newGame());
            }}
          >
            Начать заново
          </button>
        </div>
      )}
      {!bankrupt && game.cash < 0 && (
        <div className="banner warn">
          <b>Кассовый разрыв: {fmt(game.cash)}.</b> Закупки невозможны. Продайте остатки или вложите деньги из кошелька владельца («💰 Деньги владельца»).
        </div>
      )}

      <nav className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'tab active' : 'tab'} onClick={() => setTab(t.id)}>
            <span>{t.icon}</span> {t.label}
            {t.id === 'auto' && game.rules.length > 0 && <span className="pill">{game.rules.filter((r) => r.enabled).length}</span>}
          </button>
        ))}
      </nav>

      <main className="content">
        {tab === 'store' && <StoreTab goTo={setTab} openOp={openOps} />}
        {tab === 'products' && <ProductsTab />}
        {tab === 'ops' && <OpsTab focusOpId={opsFocus} clearFocus={() => setOpsFocus(null)} />}
        {tab === 'report' && <ReportTab />}
        {tab === 'auto' && <AutomationTab openOp={openOps} />}
        {tab === 'adapt' && <AdaptationTab />}
        {tab === 'growth' && <GrowthTab />}
      </main>

      <footer className="footer">
        <span>
          {saveInfo.ok ? `💾 Прогресс сохранён в браузере (${(saveInfo.bytes / 1024).toFixed(0)} КБ)` : `⚠️ Не удалось сохранить: ${saveInfo.error}`}
        </span>
        <span>Операций в журнале: {game.ops.length.toLocaleString('ru-RU')}</span>
        <ConfirmButton
          className="link"
          label="Новая игра"
          question="Удалить весь прогресс, журнал и адаптацию?"
          onConfirm={() => {
            clearSave();
            setRunning(false);
            replace(newGame());
          }}
        />
      </footer>

      {dialog === 'sim' && <SimulateDialog onClose={() => setDialog(null)} afterRun={() => setTab('report')} />}
      {dialog === 'money' && <MoneyDialog onClose={() => setDialog(null)} />}
      <Toasts />
    </div>
  );
}

function Kpi({ label, value, hint, tone, title }: { label: string; value: string; hint?: string; tone?: 'main' | 'bad' | 'owner' | 'spent'; title?: string }) {
  return (
    <div className={`kpi ${tone ?? ''}`} title={title ?? (hint ? `${label}: ${value} (${hint})` : undefined)}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {hint && <div className="kpi-hint">{hint}</div>}
    </div>
  );
}
