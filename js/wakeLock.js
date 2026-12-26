/**
 * Keeps the screen on while the app is visible. Matters most on phones:
 * once the screen locks the OS suspends the page, and with it the alerts.
 * The browser drops the lock whenever the page is hidden, so it has to be
 * requested again on return.
 */
let wanted = false;
let lock = null;

export function isWakeLockSupported() {
  return "wakeLock" in navigator;
}

async function acquire() {
  if (!wanted || lock || document.visibilityState !== "visible") return;
  try {
    const acquired = await navigator.wakeLock.request("screen");
    if (!wanted) {
      acquired.release();
      return;
    }
    lock = acquired;
    lock.addEventListener("release", () => {
      lock = null;
    });
  } catch {
    // refused (e.g. battery saver) - retried next time the page is shown
  }
}

export function setKeepAwake(on) {
  if (!isWakeLockSupported()) return;
  wanted = on;
  if (on) acquire();
  else if (lock) lock.release();
}

document.addEventListener("visibilitychange", acquire);
