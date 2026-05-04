const STATIC_CACHE_NAME = 'app-shell-v4';
const DYNAMIC_CACHE_NAME = 'dynamic-content-v3';

const STATIC_ASSETS = [
    '/',
    '/index.html',
    '/app.js',
    '/manifest.json',
    '/icons/favicon.ico',
    '/icons/icon-16x16.png',
    '/icons/icon-32x32.png',
    '/icons/icon-48x48.png',
    '/icons/icon-64x64.png',
    '/icons/icon-128x128.png',
    '/icons/icon-256x256.png',
    '/icons/icon-512x512.png',
    '/icons/icon-152x152.png'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(STATIC_CACHE_NAME)
            .then(cache => cache.addAll(STATIC_ASSETS))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys => {
            return Promise.all(
                keys.filter(key => key !== STATIC_CACHE_NAME && key !== DYNAMIC_CACHE_NAME)
                    .map(key => caches.delete(key))
            );
        }).then(() => self.clients.claim())
    );
});

self.addEventListener('push', (event) => {
    console.log('[SW] Получено push-уведомление', event);
    
    let data = { 
        title: 'Напоминание', 
        body: 'У вас запланировано событие!',
        reminderId: null
    };
    
    if (event.data) {
        try {
            data = event.data.json();
            console.log('[SW] Данные уведомления:', data);
        } catch (e) {
            data.body = event.data.text();
        }
    }
    
    const options = {
        body: data.body,
        icon: '/icons/icon-128x128.png',
        badge: '/icons/icon-48x48.png',
        vibrate: [200, 100, 200],
        timestamp: Date.now(),
        data: {
            reminderId: data.reminderId,
            url: '/'
        }
    };
    
    if (data.reminderId) {
        options.actions = [
            {
                action: 'snooze',
                title: 'Отложить на 5 минут'
            },
            {
                action: 'close',
                title: 'Закрыть'
            }
        ];
        console.log('[SW] Добавлена кнопка "Отложить" для напоминания', data.reminderId);
    }
    
    event.waitUntil(
        self.registration.showNotification(data.title, options)
    );
});

self.addEventListener('notificationclick', (event) => {
    console.log('[SW] Клик по уведомлению', event.action);
    
    const notification = event.notification;
    const action = event.action;
    
    notification.close();
    
    if (action === 'snooze') {
        const reminderId = notification.data.reminderId;
        console.log('[SW] Откладывание напоминания:', reminderId);
        
        // Отправляем запрос на сервер для откладывания
        event.waitUntil(
            fetch(`/snooze?reminderId=${reminderId}`, { method: 'POST' })
                .then(response => {
                    if (response.ok) {
                        console.log('[SW] Напоминание успешно отложено');
                        // Показываем уведомление об откладывании
                        return self.registration.showNotification(' Напоминание отложено', {
                            body: 'Вы получите его снова через 5 минут',
                            icon: '/icons/icon-128x128.png'
                        });
                    }
                })
                .catch(err => console.error('[SW] Ошибка откладывания:', err))
        );
    } else {
        event.waitUntil(
            clients.openWindow('/')
        );
    }
});


self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    
    if (url.origin !== location.origin) return;
    
    if (url.pathname.startsWith('/content/')) {
        event.respondWith(
            fetch(event.request)
                .then(networkResponse => {
                    const responseClone = networkResponse.clone();
                    caches.open(DYNAMIC_CACHE_NAME).then(cache => {
                        cache.put(event.request, responseClone);
                    });
                    return networkResponse;
                })
                .catch(async () => {
                    const cachedResponse = await caches.match(event.request);
                    if (cachedResponse) return cachedResponse;
                    return caches.match('/content/home.html');
                })
        );
        return;
    }
    
    event.respondWith(
        caches.match(event.request)
            .then(cachedResponse => {
                if (cachedResponse) return cachedResponse;
                return fetch(event.request).then(networkResponse => {
                    if (!networkResponse || networkResponse.status !== 200) {
                        return networkResponse;
                    }
                    const responseClone = networkResponse.clone();
                    caches.open(STATIC_CACHE_NAME).then(cache => {
                        cache.put(event.request, responseClone);
                    });
                    return networkResponse;
                });
            })
    );
});