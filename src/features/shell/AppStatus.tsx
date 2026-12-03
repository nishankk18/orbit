/**
 * App-wide status: a banner while the device is offline, and a toast when a new version of Orbit
 * has been deployed (the service worker waits for the person to reload, so nothing is lost mid-edit).
 */
import { onlineManager } from '@tanstack/react-query';
import { WifiOff } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { registerSW } from 'virtual:pwa-register';

function subscribe(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  const off = onlineManager.subscribe(onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
    off();
  };
}

function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine && onlineManager.isOnline(), () => true);
}

let registered = false;

export function AppStatus() {
  const online = useOnline();

  useEffect(() => {
    if (registered) return;
    registered = true;
    const update = registerSW({
      onNeedRefresh() {
        toast('A new version of Orbit is available', {
          duration: Infinity,
          action: { label: 'Reload', onClick: () => void update(true) },
        });
      },
    });
  }, []);

  // The live region stays mounted so screen readers announce the message when it appears.
  return (
    // Clicks pass through, and on phones it sits below the header row, so it never hides a control.
    <div role="status" className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex justify-center px-4 pt-[max(8px,env(safe-area-inset-top))] max-sm:top-11">
      {!online && (
        <div className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-1.5 text-[13px] text-ink-2 shadow-pop">
          <WifiOff size={14} className="shrink-0 text-warn" aria-hidden />
          You are offline. Changes will not save until you reconnect.
        </div>
      )}
    </div>
  );
}
