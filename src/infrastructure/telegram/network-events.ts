/** What mtcute asks of a platform about the network. */
interface NetworkPlatform {
  onNetworkChanged?: (fn: (connected: boolean) => void) => () => void;
}

/**
 * Tells mtcute when the internet is back, never that it went away.
 *
 * On "went away" mtcute (0.32.9) switches every connection off by hand, and on
 * "back" it only switches on those that were in use: an upload connection that
 * was resting stays off for good, and everything sent over it waits forever
 * while the main connection works. Without the first message nothing is
 * switched off by hand; a connection that broke is noticed and reopened anyway.
 */
export function onlyWhenBack<T extends NetworkPlatform>(platform: T): T {
  const listen = platform.onNetworkChanged?.bind(platform);
  if (listen)
    platform.onNetworkChanged = (fn) =>
      listen((connected) => {
        if (connected) fn(true);
      });
  return platform;
}
