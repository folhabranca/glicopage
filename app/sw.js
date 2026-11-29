// Service Worker mínimo: existe para permitir notificações no Android/iPhone (PWA) e a
// instalação na tela inicial. NÃO guarda o app em cache: os dados vêm do Nightscout
// e uma versão velha do app em cache seria pior que nenhuma.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

// Toque na notificação: volta para a aba aberta do app (ou abre uma nova)
self.addEventListener('notificationclick', event => {
    event.notification.close();
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        const open = windows.find(w => new URL(w.url).origin === self.location.origin);
        if (open) return open.focus();
        return self.clients.openWindow('./');
    })());
});
