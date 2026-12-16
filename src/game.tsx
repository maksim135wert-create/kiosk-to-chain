import type { ReactNode } from 'react';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { produce, type Draft } from 'immer';
import type { GameState } from './engine/types';
import { loadGame, newGame, saveGame, writeSave, type SaveResult } from './engine/storage';
import SaveWorker from './engine/saveWorker?worker&inline';

interface Ctx {
  game: GameState;
  /** Выполнить действие движка над черновиком состояния (одна транзакция). */
  act: (fn: (d: Draft<GameState>) => void) => void;
  replace: (g: GameState) => void;
  saveInfo: SaveResult;
}

const GameCtx = createContext<Ctx | null>(null);

export function GameProvider({ children }: { children: ReactNode }) {
  const [game, setGame] = useState<GameState>(() => loadGame() ?? newGame());
  const [saveInfo, setSaveInfo] = useState<SaveResult>({ ok: true, bytes: 0 });
  const timer = useRef<number>();
  const worker = useRef<Worker>();
  const latest = useRef(game);
  const savedVersion = useRef<GameState | null>(null); // какое состояние уже лежит в localStorage
  const reqId = useRef(0);
  const pending = useRef<GameState | null>(null);
  latest.current = game;

  const act = useCallback((fn: (d: Draft<GameState>) => void) => {
    setGame((g) => produce(g, fn));
  }, []);

  useEffect(() => {
    const w = new SaveWorker();
    worker.current = w;
    w.onmessage = (e: MessageEvent<{ id: number; data: string }>) => {
      if (e.data.id !== reqId.current) return; // пришёл устаревший результат
      savedVersion.current = pending.current;
      setSaveInfo(writeSave(e.data.data));
    };
    // При закрытии вкладки досохраняем синхронно, если последнее состояние ещё не записано
    const flush = () => {
      if (savedVersion.current !== latest.current) setSaveInfo(saveGame(latest.current));
      savedVersion.current = latest.current;
    };
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    return () => {
      w.terminate();
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
    };
  }, []);

  // Автосохранение: после паузы в действиях (во время анимации дня пишем, когда покупатели закончатся)
  useEffect(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const id = ++reqId.current;
      pending.current = game;
      worker.current?.postMessage({ id, json: JSON.stringify(game) });
    }, 700);
  }, [game]);

  return <GameCtx.Provider value={{ game, act, replace: setGame, saveInfo }}>{children}</GameCtx.Provider>;
}

export function useGame() {
  const c = useContext(GameCtx);
  if (!c) throw new Error('GameProvider missing');
  return c;
}
