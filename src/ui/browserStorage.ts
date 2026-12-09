// Хранилище сохранений в браузере. Если браузер не разрешает хранить данные
// (так бывает у страниц, открытых прямо из файлового менеджера), сохранение
// работает только до закрытия страницы, и об этом сообщается игроку.
import { MemoryStorage, type SaveStorage } from "../sim/save.ts";

export interface BrowserStorage extends SaveStorage {
  /** true, если данные переживут закрытие страницы. */
  readonly persistent: boolean;
}

export function createBrowserStorage(): BrowserStorage {
  try {
    const ls = window.localStorage;
    ls.setItem("gaia:probe", "1");
    ls.removeItem("gaia:probe");
    return {
      persistent: true,
      get: (key) => ls.getItem(key),
      set: (key, value) => ls.setItem(key, value),
    };
  } catch {
    const memory = new MemoryStorage();
    return {
      persistent: false,
      get: (key) => memory.get(key),
      set: (key, value) => memory.set(key, value),
    };
  }
}
