const http = require('http');
const https = require('https');
const { buildConnectionUrl } = require('./backendConnection.cjs');
const { DESKTOP_NOTIFICATIONS_PATH, DESKTOP_NOTIFICATION_TOKEN_HEADER, isDesktopNotificationToken } = require('./desktopNotifications.cjs');

const CONFIGURATION_OPERATIONS = new Set([
    'GET /api/v1/settings',
    'PUT /api/v1/settings',
    'GET /api/v1/settings/display-language',
    'PUT /api/v1/settings/display-language',
    'GET /api/v1/onboarding',
    'POST /api/v1/onboarding/complete',
]);

function createBackendJsonTransport({ connection, timeoutMs = 10000 }) {
    return function requestBackendJson(method, apiPath, payload, headers = {}, signal) {
        const body = payload === undefined ? null : Buffer.from(JSON.stringify(payload), 'utf8');
        return new Promise((resolve, reject) => {
            const transport = connection.protocol === 'https:' ? https : http;
            const request = transport.request(buildConnectionUrl(connection, apiPath), {
                method,
                headers: { ...headers, ...(body ? { 'content-type': 'application/json', 'content-length': body.length } : {}) },
                signal,
            }, (response) => {
                const chunks = [];
                let size = 0;
                response.on('error', reject);
                response.on('data', (chunk) => {
                    size += chunk.length;
                    if (size > 2 * 1024 * 1024) {
                        request.destroy(new Error('Vantage backend response was too large.'));
                        return;
                    }
                    chunks.push(chunk);
                });
                response.on('end', () => {
                    // Native HTTP never follows redirects, including credential-bearing mutations.
                    if (response.statusCode < 200 || response.statusCode >= 300) {
                        reject(new Error(`Vantage backend request failed with status ${response.statusCode}.`));
                        return;
                    }
                    try {
                        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
                    } catch {
                        reject(new Error('Vantage backend returned an invalid JSON response.'));
                    }
                });
            });
            request.setTimeout(timeoutMs, () => request.destroy(new Error('Vantage backend request timed out.')));
            request.on('error', () => reject(new Error('Vantage backend request failed.')));
            if (body) request.write(body);
            request.end();
        });
    };
}

function createBackendJsonRequester({ connection, waitUntilReady = async () => {}, timeoutMs } = {}) {
    const request = createBackendJsonTransport({ connection, timeoutMs });
    return async (method, apiPath, payload) => {
        if (!CONFIGURATION_OPERATIONS.has(`${method} ${apiPath}`)) throw new Error('Unsupported local backend operation.');
        await waitUntilReady();
        return request(method, apiPath, payload);
    };
}

function createDesktopNotificationsRequester({ connection, token, timeoutMs = 3000 }) {
    if (!isDesktopNotificationToken(token)) throw new Error('Invalid local desktop notification credentials.');
    const request = createBackendJsonTransport({ connection, timeoutMs });
    return signal => request('POST', DESKTOP_NOTIFICATIONS_PATH, undefined,
        { [DESKTOP_NOTIFICATION_TOKEN_HEADER]: token }, signal);
}

module.exports = { createBackendJsonRequester, createDesktopNotificationsRequester };
