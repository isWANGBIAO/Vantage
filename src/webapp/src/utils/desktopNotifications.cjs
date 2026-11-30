const DESKTOP_NOTIFICATIONS_PATH = '/api/v1/internal/desktop-notifications/drain';
const DESKTOP_NOTIFICATION_TOKEN_HEADER = 'X-Vantage-Desktop-Notification-Token';
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

function isDesktopNotificationToken(value) {
    return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

function createDesktopNotifications({ Notification, onError = () => {} }) {
    const active = new Map();
    const isSupported = () => Boolean(Notification?.isSupported());
    function show(options, { click, shown, failed } = {}) {
        if (!isSupported()) throw new Error('System notifications are unavailable.');
        const notification = new Notification(options);
        const release = () => {
            clearTimeout(active.get(notification));
            active.delete(notification);
        };
        if (active.size >= 64) {
            const oldest = active.keys().next().value;
            clearTimeout(active.get(oldest));
            active.delete(oldest);
            oldest.close?.();
        }
        const timer = setTimeout(release, 10 * 60 * 1000);
        timer.unref?.();
        active.set(notification, timer);
        notification.on('close', release);
        if (click) notification.on('click', click);
        if (shown) notification.on('show', shown);
        notification.on('failed', (_event, error) => {
            release();
            (failed || onError)(error);
        });
        try {
            notification.show();
        } catch (error) {
            release();
            throw error;
        }
    }
    return { show, isSupported };
}

function startSedentaryNotifications({ drain, show, onError = () => {}, signal, intervalMs = 5000 }) {
    let timer;
    let reported = false;
    const controller = new AbortController();
    const stop = () => {
        signal?.removeEventListener('abort', stop);
        controller.abort();
        clearTimeout(timer);
    };
    const tick = async () => {
        try {
            const response = await drain(controller.signal);
            if (controller.signal.aborted) return;
            if (!Array.isArray(response?.events)) throw new Error('Invalid desktop notification response.');
            for (const event of response.events.slice(0, 16)) {
                if (event?.kind === 'sedentary' && Number.isSafeInteger(event.minutes) && event.minutes > 0) {
                    show(event.minutes);
                }
            }
            reported = false;
        } catch (error) {
            if (!controller.signal.aborted && !reported) {
                reported = true;
                onError(error);
            }
        } finally {
            if (!controller.signal.aborted) {
                timer = setTimeout(tick, intervalMs);
                timer.unref?.();
            }
        }
    };
    if (signal?.aborted) stop();
    else {
        signal?.addEventListener('abort', stop, { once: true });
        void tick();
    }
    return stop;
}

module.exports = {
    createDesktopNotifications, startSedentaryNotifications, isDesktopNotificationToken,
    DESKTOP_NOTIFICATIONS_PATH, DESKTOP_NOTIFICATION_TOKEN_HEADER,
};
