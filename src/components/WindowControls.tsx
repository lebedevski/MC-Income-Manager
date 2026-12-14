import { useEffect, useState } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import { detectRuntimePlatform } from '../core/platform';

/**
 * Seamless FlClash-style borderless Windows titlebar controls.
 * Renders only inside the Windows Tauri desktop app, blending naturally into
 * both Light and Dark themes without any ugly Win32 system bar.
 */
export function WindowControls() {
  const isTauri = detectRuntimePlatform() === 'tauri';
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    let unlisten: (() => void) | undefined;

    (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        if (active) setMaximized(await win.isMaximized());
        unlisten = await win.onResized(async () => {
          if (active) setMaximized(await win.isMaximized());
        });
      } catch {
        // ignore outside Tauri
      }
    })();

    return () => {
      active = false;
      unlisten?.();
    };
  }, [isTauri]);

  if (!isTauri) return null;

  const handleMinimize = async () => {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().minimize();
  };

  const handleMaximize = async () => {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    await win.toggleMaximize();
    setMaximized(await win.isMaximized());
  };

  const handleClose = async () => {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().close();
  };

  return (
    <div className="win-controls" aria-label="窗口控制">
      <button
        type="button"
        className="win-ctrl-btn"
        onClick={handleMinimize}
        title="最小化"
        aria-label="最小化"
      >
        <Minus size={14} strokeWidth={2.2} />
      </button>
      <button
        type="button"
        className="win-ctrl-btn"
        onClick={handleMaximize}
        title={maximized ? '还原窗口' : '最大化'}
        aria-label={maximized ? '还原窗口' : '最大化'}
      >
        {maximized ? <Copy size={12} strokeWidth={2.2} /> : <Square size={12} strokeWidth={2.2} />}
      </button>
      <button
        type="button"
        className="win-ctrl-btn close"
        onClick={handleClose}
        title="关闭（可最小化到托盘）"
        aria-label="关闭"
      >
        <X size={14} strokeWidth={2.2} />
      </button>
    </div>
  );
}
