/* 站点 Service Worker：离线打开看过的页面 + 浏览器推送。不缓存写请求，不缓存登录相关接口。 */

const SHELL_CACHE = "tiez-shell-v1";
const ASSET_CACHE = "tiez-assets-v1";
const DATA_CACHE = "tiez-data-v1";
const KEEP = [SHELL_CACHE, ASSET_CACHE, DATA_CACHE];
/** 离线可读的数据接口：主题详情与楼层、列表；其余接口一律走网络 */
const DATA_PATTERN = /^\/api\/(threads(\/[^/]+(\/posts)?)?|boards)$/;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !KEEP.includes(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

/** 先网络后缓存：在线时永远拿最新的，离线时退回最后一次成功的响应 */
async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

/** 带内容哈希的产物：缓存命中即用 */
async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    // 所有页面共用同一个外壳；离线时任意深链接都回最后一次的外壳
    event.respondWith(
      networkFirst(request, SHELL_CACHE).catch(async () => {
        const cache = await caches.open(SHELL_CACHE);
        const shell = (await cache.match("/")) ?? (await cache.keys().then((keys) => keys[0] && cache.match(keys[0])));
        return shell ?? Response.error();
      }),
    );
    return;
  }
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (DATA_PATTERN.test(url.pathname)) {
    event.respondWith(networkFirst(request, DATA_CACHE));
  }
});

self.addEventListener("push", (event) => {
  let payload = { title: "新通知", body: "", url: "/notifications" };
  try {
    payload = { ...payload, ...event.data.json() };
  } catch {
    // 推送内容不是 JSON 时用默认文案
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      data: { url: payload.url },
      tag: payload.url,
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ("focus" in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
