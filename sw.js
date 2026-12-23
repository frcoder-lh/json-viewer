// JSON Viewer Service Worker：应用外壳预缓存 + 离线可用
// 修改静态资源后请更新 CACHE_VERSION，触发缓存更新
const CACHE_VERSION = 'v2';
const CACHE_NAME = 'json-viewer-' + CACHE_VERSION;
const PRECACHE_URLS = [
    './index.html',
    './manifest.json',
    './css/main.css',
    './js/jquery-3.7.1.min.js',
    './js/jquery.ztree.core.min.js',
    './js/jquery.ztree.exhide.min.js',
    './js/main.js',
    './image/favicon.ico',
    './image/gotoTop.png',
    './image/line_conn.gif',
    './image/zTreeStandard.gif',
    './image/zTreeStandard.png',
    './image/icon-192.png',
    './image/icon-512.png'
];

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(function (cache) {
                return cache.addAll(PRECACHE_URLS);
            })
            .then(function () {
                return self.skipWaiting();
            })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys()
            .then(function (keys) {
                return Promise.all(keys.map(function (key) {
                    if (key !== CACHE_NAME) return caches.delete(key);
                }));
            })
            .then(function () {
                return self.clients.claim();
            })
    );
});

self.addEventListener('fetch', function (event) {
    const request = event.request;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    // 页面导航：网络优先，离线时回退到缓存的首页
    if (request.mode === 'navigate') {
        event.respondWith(
            fetch(request)
                .then(function (response) {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then(function (cache) {
                        cache.put(request, copy);
                    });
                    return response;
                })
                .catch(function () {
                    return caches.match(request).then(function (cached) {
                        return cached || caches.match('./index.html');
                    });
                })
        );
        return;
    }

    // 静态资源：缓存优先，同时后台更新缓存
    event.respondWith(
        caches.match(request).then(function (cached) {
            const network = fetch(request)
                .then(function (response) {
                    if (response && response.status === 200 && response.type === 'basic') {
                        const copy = response.clone();
                        caches.open(CACHE_NAME).then(function (cache) {
                            cache.put(request, copy);
                        });
                    }
                    return response;
                })
                .catch(function () {
                    return cached;
                });
            return cached || network;
        })
    );
});
