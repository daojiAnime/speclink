/** 假的 xterm.js 事件：插件或终端用 `on` 訂閱，測試用 `tell` 发送。 */
export function fakeEvent<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    on: (listener: (value: T) => void) => {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    tell: (value: T) => {
      for (const listener of [...listeners]) listener(value);
    },
  };
}
