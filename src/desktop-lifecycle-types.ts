declare global {
  interface Window {
    desktopLifecycle: {
      reload(): void;
      onLeaveRequest(callback: (action: 'close' | 'reload') => void): () => void;
    };
  }
}

export {};
