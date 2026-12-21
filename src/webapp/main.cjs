const {
    app,
    BrowserWindow,
    Tray,
    Menu,
    nativeImage,
    nativeTheme,
    ipcMain,
    dialog,
    shell,
    systemPreferences,
    session,
    Notification,
    safeStorage,
    protocol,
    crashReporter,
    powerMonitor,
} = require('electron');

// Keep Chromium's normal compositor: blanket software rendering makes the
// blurred, high-DPI UI scroll slowly. Unneeded page WebGL is disabled below;
// the backend's independent OpenCL policy remains unchanged.

const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const { randomBytes } = require('node:crypto');
const { resolveBackendConnection, buildConnectionUrl } = require('./src/utils/backendConnection.cjs');
const { createBackendJsonRequester, createDesktopNotificationsRequester } = require('./src/utils/backendTransport.cjs');
const { createDesktopNotifications, startSedentaryNotifications, isDesktopNotificationToken } = require('./src/utils/desktopNotifications.cjs');
const { APP_SCHEME, APP_ORIGIN, APP_ENTRY_URL, APP_SCHEME_PRIVILEGES, installAppProtocol, isTrustedAppUrl } = require('./src/utils/appProtocol.cjs');

// Must precede app readiness; no CSP bypass or insecure web preferences.
protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: APP_SCHEME_PRIVILEGES }]);
const { resolveRuntimePaths, ensureRuntimeDirs } = require('./src/utils/runtimePaths.cjs');
const { readAvatar } = require('./src/utils/avatarFile.cjs');
const { applyLaunchAtLoginSetting } = require('./src/utils/autoLaunch.cjs');
const { ensureBundledBackendReady, terminateBundledBackendProcess, resolveBundledBackendExecutable } = require('./src/utils/backendRuntime.cjs');
const { resolveAppBuildInfo } = require('./src/utils/buildInfo.cjs');
const { createBoundedLogger } = require('./src/utils/boundedLogger.cjs');
const { loadAppIcon } = require('./src/utils/appIcon.cjs');
const { handleWindowCloseShortcut } = require('./src/utils/windowCloseShortcut.cjs');
const { createCrashDiagnostics } = require('./src/utils/crashDiagnostics.cjs');
const { prepareIndependentLaunch } = require('./src/utils/desktopLaunch.cjs');
const { isUpdateQuitRelay, isUpdateQuitRequest, relayUpdateQuit } = require('./src/utils/updateQuit.cjs');
const { startExitObserver, monitorExitObserver, isSessionProcessAlive } = require('./src/utils/exitObserver.cjs');
const { installNeverStopBridge } = require('./src/utils/neverStopBridge.cjs');
const { createNeverStopQuitGate } = require('./src/utils/neverStopLifecycle.cjs');
const { resolveNeverStopPaths } = require('./src/utils/neverStopPaths.cjs');
const { createVantageNeverStopService } = require('./never-stop/core/vantage-service.cjs');
const { retireLegacyStartup } = require('./never-stop/core/legacy-startup.cjs');
const packageJson = require('./package.json');
const WINDOWS_APP_USER_MODEL_ID = 'com.vantage.app';
// A packaged app never trusts a launcher-supplied helper override for its
// isolation evidence. Development launches keep their existing ownership.
const updateQuitRelay = isUpdateQuitRelay({ platform: process.platform, isPackaged: app.isPackaged, argv: process.argv });
const desktopStartup = updateQuitRelay ? { action: 'update-quit-relay' } : prepareIndependentLaunch({
    isPackaged: app.isPackaged,
    appExecutable: process.execPath,
    backendExecutable: app.isPackaged ? resolveBundledBackendExecutable({ env: {} }) : null,
});
let buildInfo = {};
try {
    buildInfo = require('./build-info.json');
} catch {
    buildInfo = {};
}

const projectRoot = path.join(__dirname, '..', '..');
const runtimePaths = resolveRuntimePaths({
    appMode: app.isPackaged ? 'packaged' : undefined,
    app,
    env: process.env,
    projectRoot,
    platform: process.platform,
});

if (desktopStartup.action === 'continue') ensureRuntimeDirs(runtimePaths);

const logsDir = runtimePaths.logDir;
const logFile = path.join(logsDir, `electron_${new Date().toISOString().split('T')[0]}.log`);
let log = {
    info: () => {},
    warn: () => {},
    error: () => {},
};
const isDev = runtimePaths.appMode !== 'packaged' && !app.isPackaged && process.env.NODE_ENV !== 'production';
const shouldManageLoginItem = runtimePaths.appMode === 'packaged' || app.isPackaged;
const backendConnection = resolveBackendConnection({ env: process.env });
const DEFAULT_SETTINGS = {
    display_language: 'system',
    theme: 'dark',
    theme_mode: 'dark',
    launch_at_login: false,
};
let canonicalSettings = { ...DEFAULT_SETTINGS };
buildInfo = resolveAppBuildInfo({
    staticBuildInfo: buildInfo,
    projectRoot,
    appMode: runtimePaths.appMode,
    isPackaged: app.isPackaged,
});

const MAIN_PROCESS_COPY = {
    'en-US': {
        trayShowWindow: 'Show Window',
        trayOpenLogs: 'Open Logs Folder',
        trayQuit: 'Quit',
        legacyRootTitle: 'Select Legacy Vantage Source Folder',
        startupErrorTitle: 'Vantage failed to start',
        sedentaryTitle: 'Vantage · Time to Move',
        sedentaryBody: minutes => `You have been sitting for ${minutes} minutes. Stand up and take a short break.`,
    },
    'zh-CN': {
        trayShowWindow: '显示窗口',
        trayOpenLogs: '打开日志目录',
        trayQuit: '退出',
        legacyRootTitle: '选择旧版 Vantage 源目录',
        startupErrorTitle: 'Vantage 启动失败',
        sedentaryTitle: 'Vantage · 久坐提醒',
        sedentaryBody: minutes => `你已连续坐了 ${minutes} 分钟，起来活动一下吧。`,
    },
};

let mainWindow = null;
let tray = null;
let bundledBackendProcess = null;
let backendReadyPromise = Promise.resolve();
let rendererCameraFramePostInFlight = false;
let rendererCameraFramePostPending = null;
let crashDiagnostics = null;
let stopExitObserverHealth = () => {};
let neverStopService = null;
let neverStopServicePromise = null;
let neverStopInitError = null;
let neverStopBridge = null;
let neverStopQuitGate = null;
const notificationLifetime = new AbortController();
const desktopNotifications = createDesktopNotifications({
    Notification,
    onError: error => log.warn('System notification failed', error),
});

function watchSedentaryNotifications(token) {
    if (!isDesktopNotificationToken(token) || !desktopNotifications.isSupported()) return;
    startSedentaryNotifications({
        drain: createDesktopNotificationsRequester({ connection: backendConnection, token }),
        show: minutes => {
            const { sedentaryTitle, sedentaryBody } = getMainProcessCopy();
            desktopNotifications.show({ title: sedentaryTitle, body: sedentaryBody(minutes) });
        },
        onError: () => log.warn('Local desktop notification bridge is temporarily unavailable'),
        signal: notificationLifetime.signal,
    });
}

function openNeverStopPage(projectId) {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    mainWindow.show();
    mainWindow.focus();
    const contents = mainWindow.webContents;
    const send = () => contents.send('never-stop:open', { selectedProjectId: projectId || null });
    if (contents.isLoadingMainFrame()) mainWindow.once('ready-to-show', send);
    else send();
}

async function pickNeverStopDirectory(create) {
    if (create) {
        const result = await dialog.showSaveDialog(mainWindow, {
            title: '新建项目文件夹', buttonLabel: '新建文件夹',
            defaultPath: '新项目', properties: ['createDirectory', 'showOverwriteConfirmation'],
        });
        if (result.canceled) return null;
        await fs.promises.mkdir(result.filePath, { recursive: true });
        return result.filePath;
    }
    const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择项目根目录', properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
}

function testNeverStopNotification() {
    if (!desktopNotifications.isSupported()) throw new Error('当前平台不支持原生通知，请检查系统设置');
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve({ status: 'requested', message: '已请求系统通知；请核对通知中心。' }), 2000);
        const failed = error => {
            clearTimeout(timer);
            reject(new Error(`系统通知失败：${error}`));
        };
        try {
            desktopNotifications.show({ title: 'Vantage · Never Stop', body: '这是一条测试提醒。点击返回项目。' }, {
                click: () => openNeverStopPage(),
                shown: () => { clearTimeout(timer); resolve({ status: 'shown', message: '系统已确认显示通知。' }); },
                failed,
            });
        } catch (error) { failed(error); }
    });
}

function getTitleBarOverlayOptions(theme = 'dark') {
    const isLight = theme === 'light';

    return {
        color: '#00000000', // Continue the renderer's toolbar underneath the Windows caption buttons.
        symbolColor: isLight ? '#1a1a2e' : '#f7f7fb',
        height: 64,
    };
}

const requestBackendJson = createBackendJsonRequester({
    connection: backendConnection,
    waitUntilReady: () => backendReadyPromise,
});

function getPlatformDescriptor() {
    return {
        kind: 'electron',
        os: process.platform,
        capabilities: {
            customTitleBar: process.platform === 'win32',
            openSettingsPath: true,
            pickLegacyRoot: true,
            readAvatar: true,
            launchAtLogin: shouldManageLoginItem,
            cameraAccess: true,
            notifications: desktopNotifications.isSupported(),
            minimizeToTray: true,
        },
        backend: { ...backendConnection, rendererOrigin: isDev ? 'http://localhost:5173' : APP_ORIGIN },
        systemLocale: app.getLocale(),
        app: {
            version: packageJson.version,
            buildDate: buildInfo.build_date || null,
            buildCommit: buildInfo.build_commit || null,
            mode: runtimePaths.appMode,
            backendRuntimePath: runtimePaths.runtimeDir,
            dataDir: runtimePaths.dataDir,
        },
    };
}

function sanitizeDisplayLanguage(value) {
    return value === 'zh-CN' || value === 'en-US' || value === 'system' ? value : 'system';
}

function resolveEffectiveThemeForMain(settings = canonicalSettings) {
    const themeMode = settings.theme_mode || settings.theme || 'dark';
    if (themeMode === 'auto') {
        return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
    }
    return themeMode === 'light' ? 'light' : 'dark';
}

function getWindowChromeOptions() {
    const options = {
        autoHideMenuBar: true,
    };

    if (process.platform === 'win32') {
        options.titleBarStyle = 'hidden';
        options.titleBarOverlay = getTitleBarOverlayOptions(resolveEffectiveThemeForMain());
    }

    return options;
}

const CAMERA_PERMISSION_PRIME_CHANNEL = 'camera:prime-renderer-access';
const CAMERA_PERMISSION_RESULT_CHANNEL = 'camera:renderer-access-result';
const CAMERA_FRAME_BRIDGE_START_CHANNEL = 'camera:start-frame-bridge';
const CAMERA_FRAME_BRIDGE_RESULT_CHANNEL = 'camera:frame-bridge-result';
const CAMERA_FRAME_BRIDGE_ERROR_CHANNEL = 'camera:frame-bridge-error';
const CAMERA_FRAME_CHANNEL = 'camera:renderer-frame';
const RENDERER_CAMERA_FRAME_INTENT = 'renderer-camera-frame';
const RENDERER_CAMERA_MAX_FRAME_BYTES = 8 * 1024 * 1024;

function mapLocaleToSupportedLanguage(locale) {
    return typeof locale === 'string' && locale.trim().toLowerCase().startsWith('zh')
        ? 'zh-CN'
        : 'en-US';
}

function getEffectiveDisplayLanguageForMain() {
    const displayLanguage = sanitizeDisplayLanguage(canonicalSettings.display_language);
    return displayLanguage === 'system'
        ? mapLocaleToSupportedLanguage(app.getLocale())
        : displayLanguage;
}

function getMainProcessCopy() {
    const language = getEffectiveDisplayLanguageForMain();
    return MAIN_PROCESS_COPY[language] || MAIN_PROCESS_COPY['en-US'];
}

function openMacosCameraPrivacySettings(reason) {
    if (process.platform !== 'darwin') {
        return;
    }

    const privacyUrl = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera';
    shell.openExternal(privacyUrl)
        .then(() => {
            log.warn(`Opened macOS camera privacy settings: ${reason}`);
        })
        .catch((error) => {
            log.warn(`Failed to open macOS camera privacy settings: ${error.message}`);
        });
}

function configureMediaPermissionHandler() {
    if (process.platform !== 'darwin' || !session?.defaultSession?.setPermissionRequestHandler) {
        return;
    }

    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details = {}) => {
        const isMainWindowRequest = Boolean(mainWindow && webContents === mainWindow.webContents);
        const requestedMediaTypes = Array.isArray(details.mediaTypes) ? details.mediaTypes : [];
        const isCameraMediaRequest = permission === 'media'
            && (requestedMediaTypes.length === 0 || requestedMediaTypes.includes('video'));

        if (isMainWindowRequest && isCameraMediaRequest) {
            log.info('Approved renderer media permission request for camera priming');
            callback(true);
            return;
        }

        callback(false);
    });
}

function waitForMainWindowLoad({ timeoutMs = 3000 } = {}) {
    if (!mainWindow || !mainWindow.webContents || typeof mainWindow.webContents.isLoading !== 'function') {
        return Promise.resolve(false);
    }

    if (!mainWindow.webContents.isLoading()) {
        return Promise.resolve(true);
    }

    return new Promise((resolve) => {
        let settled = false;

        const finish = (loaded) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            mainWindow?.webContents?.off('did-finish-load', onFinishLoad);
            mainWindow?.webContents?.off('did-fail-load', onFailLoad);
            resolve(loaded);
        };

        const onFinishLoad = () => finish(true);
        const onFailLoad = () => finish(false);
        const timer = setTimeout(() => finish(false), timeoutMs);

        mainWindow.webContents.once('did-finish-load', onFinishLoad);
        mainWindow.webContents.once('did-fail-load', onFailLoad);
    });
}

async function requestRendererCameraAccess({ timeoutMs = 5000 } = {}) {
    if (process.platform !== 'darwin' || !mainWindow || !mainWindow.webContents) {
        return null;
    }

    await waitForMainWindowLoad({ timeoutMs: Math.min(timeoutMs, 3000) });

    return new Promise((resolve) => {
        let settled = false;

        const finish = (result) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            ipcMain.off(CAMERA_PERMISSION_RESULT_CHANNEL, onRendererResult);
            resolve(result);
        };

        const onRendererResult = (event, result = {}) => {
            if (event.sender !== mainWindow?.webContents) {
                return;
            }

            const granted = result?.granted === true;
            const errorMessage = typeof result?.error === 'string' ? result.error : null;
            log.info(`Renderer camera access result: ${JSON.stringify({ granted, error: errorMessage })}`);
            finish(granted);
        };

        const timer = setTimeout(() => {
            log.warn('Renderer camera access request timed out; continuing backend startup');
            finish(null);
        }, timeoutMs);

        ipcMain.on(CAMERA_PERMISSION_RESULT_CHANNEL, onRendererResult);
        log.info('Requesting renderer camera access priming');
        mainWindow.webContents.send(CAMERA_PERMISSION_PRIME_CHANNEL);
    });
}

async function requestMacosCameraAccess({ timeoutMs = 5000 } = {}) {
    if (process.platform !== 'darwin') {
        return null;
    }

    if (typeof systemPreferences.getMediaAccessStatus === 'function') {
        const status = systemPreferences.getMediaAccessStatus('camera');
        log.info(`macOS camera permission status: ${status}`);
        if (status === 'granted') {
            return true;
        }
        if (status === 'denied' || status === 'restricted') {
            openMacosCameraPrivacySettings(status);
            return false;
        }
    }

    const rendererAccess = await requestRendererCameraAccess({ timeoutMs });

    if (typeof systemPreferences.askForMediaAccess !== 'function') {
        return rendererAccess;
    }

    if (rendererAccess === true) {
        log.info('Renderer camera access granted; confirming macOS camera media access');
    }

    const accessRequest = systemPreferences.askForMediaAccess('camera')
        .then((granted) => {
            log.info(`macOS camera permission ${granted ? 'granted' : 'not granted'}`);
            return granted;
        })
        .catch((error) => {
            log.warn(`macOS camera permission request failed: ${error.message}`);
            return false;
        });

    const timeout = new Promise((resolve) => {
        setTimeout(() => {
            log.warn('macOS camera permission request still pending; continuing backend startup');
            openMacosCameraPrivacySettings('request pending');
            resolve(null);
        }, timeoutMs);
    });

    const confirmedAccess = await Promise.race([accessRequest, timeout]);
    return confirmedAccess === null ? rendererAccess : Boolean(confirmedAccess || rendererAccess === true);
}

function postRendererCameraFrame(frameBytes) {
    let frameBuffer = null;
    try {
        frameBuffer = Buffer.isBuffer(frameBytes) ? frameBytes : Buffer.from(frameBytes);
    } catch {
        return;
    }

    if (!frameBuffer.length || frameBuffer.length > RENDERER_CAMERA_MAX_FRAME_BYTES) {
        return;
    }

    if (rendererCameraFramePostInFlight) {
        rendererCameraFramePostPending = frameBuffer;
        return;
    }

    rendererCameraFramePostInFlight = true;
    let settled = false;

    const finish = () => {
        if (settled) {
            return;
        }
        settled = true;
        rendererCameraFramePostInFlight = false;
        if (rendererCameraFramePostPending) {
            const pendingFrame = rendererCameraFramePostPending;
            rendererCameraFramePostPending = null;
            setImmediate(() => postRendererCameraFrame(pendingFrame));
        }
    };

    const request = (backendConnection.protocol === 'https:' ? https : http).request(
        buildConnectionUrl(backendConnection, '/api/v1/camera/frame'),
        {
            method: 'POST',
            timeout: 3000,
            headers: {
                'content-type': 'image/jpeg',
                'content-length': frameBuffer.length,
                'x-vantage-intent': RENDERER_CAMERA_FRAME_INTENT,
            },
        },
        (response) => {
            response.resume();
            response.on('end', finish);
        },
    );

    request.on('timeout', () => {
        request.destroy(new Error('Renderer camera frame post timed out'));
    });
    request.on('error', finish);
    request.write(frameBuffer);
    request.end();
}

async function startRendererCameraFrameBridge({ intervalMs = 500 } = {}) {
    if (process.platform !== 'darwin' || !mainWindow || !mainWindow.webContents) {
        return;
    }

    await waitForMainWindowLoad({ timeoutMs: 3000 });
    log.info('Starting renderer camera frame bridge');
    mainWindow.webContents.send(CAMERA_FRAME_BRIDGE_START_CHANNEL, {
        intervalMs,
        width: 1280,
        height: 720,
        quality: 0.82,
    });
}

const settingsPathAllowlist = {
    config: () => runtimePaths.configDir,
    history: () => runtimePaths.historyDir,
    logs: () => runtimePaths.logDir,
    plots: () => runtimePaths.plotDir,
    cache: () => runtimePaths.cacheDir,
    runtime: () => runtimePaths.runtimeDir,
    data: () => runtimePaths.dataDir,
};

function resolveAllowedSettingsPath(pathKey) {
    const resolver = Object.hasOwn(settingsPathAllowlist, pathKey) ? settingsPathAllowlist[pathKey] : null;
    if (!resolver) {
        return null;
    }

    const resolvedPath = path.resolve(resolver());
    const allowedPaths = Object.values(settingsPathAllowlist).map((entry) => path.resolve(entry()));
    return allowedPaths.includes(resolvedPath) ? resolvedPath : null;
}

async function readSavedPreferences() {
    const payload = await requestBackendJson('GET', '/api/v1/settings');
    if (!payload?.settings || typeof payload.settings !== 'object' || Array.isArray(payload.settings)) {
        throw new Error('Vantage backend returned invalid preferences.');
    }
    canonicalSettings = { ...DEFAULT_SETTINGS, ...payload.settings };
    return canonicalSettings;
}

function syncTrayMenu() {
    if (!tray) {
        return;
    }

    const copy = getMainProcessCopy();
    const contextMenu = Menu.buildFromTemplate([
        {
            label: copy.trayShowWindow,
            click: () => {
                mainWindow?.show();
                mainWindow?.focus();
                log.info('Window restored from tray');
            },
        },
        { type: 'separator' },
        {
            label: copy.trayOpenLogs,
            click: () => {
                void shell.openPath(logsDir);
            },
        },
        { type: 'separator' },
        {
            label: copy.trayQuit,
            click: () => {
                log.info('User requested quit from tray');
                app.isQuitting = true;
                app.quit();
            },
        },
    ]);

    tray.setToolTip('Vantage');
    tray.setContextMenu(contextMenu);
}

process.on('uncaughtException', (error) => {
    log.error('Uncaught Exception', error);
});

process.on('unhandledRejection', (reason, promise) => {
    log.error(`Unhandled Rejection at: ${promise}, reason: ${reason}`);
});

// Narrow native transport: this IPC cannot request arbitrary URLs or backend paths.
ipcMain.on('platform:get-descriptor', (event) => {
    event.returnValue = event.sender === mainWindow?.webContents ? getPlatformDescriptor() : null;
});

ipcMain.handle('backend:wait-until-ready', async () => {
    await backendReadyPromise;
    return { ready: true };
});

ipcMain.handle('backend:configuration-request', async (event, method, apiPath, payload) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unsupported renderer.');
    return requestBackendJson(method, apiPath, payload);
});

ipcMain.handle('platform:read-avatar', async (event) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame
        || !isTrustedRendererDocument(event.senderFrame?.url)) throw new Error('Unsupported renderer.');
    // The default development data directory is the public source checkout.
    if (path.resolve(runtimePaths.dataDir) === path.resolve(projectRoot)) return { status: 'missing' };
    return readAvatar(runtimePaths.dataDir);
});

let nativePreferencesInFlight = null;
function applySavedNativePreferences() {
    if (!nativePreferencesInFlight) {
        nativePreferencesInFlight = (async () => {
            const settings = await readSavedPreferences();
            if (shouldManageLoginItem) {
                applyLaunchAtLoginSetting({ app, enabled: settings.launch_at_login });
            }
            syncTrayMenu();
            if (mainWindow && process.platform === 'win32' && typeof mainWindow.setTitleBarOverlay === 'function') {
                mainWindow.setTitleBarOverlay(getTitleBarOverlayOptions(resolveEffectiveThemeForMain()));
            }
            return { applied: true };
        })().finally(() => { nativePreferencesInFlight = null; });
    }
    return nativePreferencesInFlight;
}

ipcMain.handle('platform:apply-saved-preferences', async (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unsupported renderer.');
    // A focus-triggered read may have begun before this write committed.
    if (nativePreferencesInFlight) await nativePreferencesInFlight.catch(() => {});
    return applySavedNativePreferences();
});

ipcMain.on('platform:show-notification', (event, { title, body } = {}) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow?.webContents.mainFrame
        || !isTrustedRendererDocument(event.senderFrame?.url) || !desktopNotifications.isSupported()) return;
    try {
        desktopNotifications.show({ title: String(title || 'Vantage'), body: String(body || '') });
    } catch (error) {
        log.warn('System notification failed', error);
    }
});

ipcMain.on('platform:minimize-to-tray', (event) => {
    if (event.sender === mainWindow?.webContents) mainWindow.hide();
});

ipcMain.on(CAMERA_FRAME_CHANNEL, (event, frameBytes) => {
    if (event.sender !== mainWindow?.webContents) {
        return;
    }
    postRendererCameraFrame(frameBytes);
});

ipcMain.on(CAMERA_FRAME_BRIDGE_RESULT_CHANNEL, (event, result = {}) => {
    if (event.sender !== mainWindow?.webContents) {
        return;
    }

    if (result.started) {
        const mode = typeof result.mode === 'string' ? result.mode : 'unknown';
        log.info(`Renderer camera frame bridge ${result.reused ? 'reused' : 'started'} (${mode})`);
    } else {
        const errorMessage = typeof result.error === 'string' ? result.error : 'unknown error';
        log.warn(`Renderer camera frame bridge failed: ${errorMessage}`);
    }
});

ipcMain.on(CAMERA_FRAME_BRIDGE_ERROR_CHANNEL, (event, result = {}) => {
    if (event.sender !== mainWindow?.webContents) {
        return;
    }

    const errorMessage = typeof result.error === 'string' ? result.error : 'unknown error';
    log.warn(`Renderer camera frame capture failed: ${errorMessage}`);
});

ipcMain.handle('platform:open-settings-path', async (event, pathKey) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unsupported renderer.');
    const targetPath = resolveAllowedSettingsPath(pathKey);
    if (!targetPath) {
        return { opened: false, error: 'Path is not allowed.' };
    }

    fs.mkdirSync(targetPath, { recursive: true });
    const error = await shell.openPath(targetPath);
    return {
        opened: !error,
        path: targetPath,
        error: error || null,
    };
});

ipcMain.handle('platform:pick-legacy-root', async (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unsupported renderer.');
    const copy = getMainProcessCopy();
    const result = await dialog.showOpenDialog({
        properties: ['openDirectory'],
        title: copy.legacyRootTitle,
    });

    return {
        path: result.canceled ? null : (result.filePaths[0] || null),
    };
});

ipcMain.handle('platform:pick-body-analysis-directory', async (event, kind) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unsupported renderer.');
    if (!['leg', 'scalp', 'model'].includes(kind)) throw new Error('Unsupported directory selection.');
    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openDirectory'],
        title: { leg: '选择腿毛照片目录', scalp: '选择头皮照片目录', model: '选择本地 SAM3 模型目录' }[kind],
    });
    return { path: result.canceled ? null : (result.filePaths[0] || null) };
});

ipcMain.handle('platform:get-system-locale', async (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unsupported renderer.');
    return app.getLocale();
});

ipcMain.handle('platform:set-title-bar-theme', async (event, theme) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unsupported renderer.');
    const sourceWindow = BrowserWindow.fromWebContents(event.sender);
    if (!sourceWindow || process.platform !== 'win32' || typeof sourceWindow.setTitleBarOverlay !== 'function') {
        return { applied: false };
    }

    sourceWindow.setTitleBarOverlay(getTitleBarOverlayOptions(theme === 'light' ? 'light' : 'dark'));
    return { applied: true };
});

function isTrustedRendererDocument(value) {
    if (!isDev) return isTrustedAppUrl(value, { documentOnly: true });
    try {
        const url = new URL(value);
        return url.origin === 'http://localhost:5173' && !url.username && !url.password;
    } catch { return false; }
}

function createWindow() {
    log.info('Creating main window...');

    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 1000,
        minHeight: 700,
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
            webgl: false,
        },
        icon: loadAppIcon({ appRoot: __dirname, nativeImage }).iconPath,
        title: 'Vantage',
        backgroundColor: '#050508',
        show: false,
        ...getWindowChromeOptions(),
    });

    mainWindow.webContents.on('before-input-event', (event, input) => {
        handleWindowCloseShortcut(event, input, mainWindow);
    });

    if (isDev) {
        log.info('Loading Vite dev server: http://localhost:5173');
        void mainWindow.loadURL('http://localhost:5173');
        mainWindow.webContents.openDevTools();
    } else {
        log.info(`Loading production app: ${APP_ENTRY_URL}`);
        void mainWindow.loadURL(APP_ENTRY_URL);
    }

    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const preventUntrustedNavigation = (event, target) => {
        if (!isTrustedRendererDocument(target)) event.preventDefault();
    };
    mainWindow.webContents.on('will-navigate', preventUntrustedNavigation);
    mainWindow.webContents.on('will-redirect', preventUntrustedNavigation);
    mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());

    mainWindow.once('ready-to-show', () => {
        log.info('Window ready, showing...');
        mainWindow.maximize();
        mainWindow.show();
    });

    mainWindow.webContents.on('crashed', (event, killed) => {
        log.error(`Renderer process crashed (killed: ${killed})`);
    });

    mainWindow.webContents.on('render-process-gone', (event, details) => {
        log.error(`Renderer process gone: ${details.reason}`);
        crashDiagnostics?.recordExit('renderer', details);
    });

    mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDesc, validatedURL) => {
        log.error(`Failed to load URL: ${validatedURL}, Error: ${errorCode} - ${errorDesc}`);
    });

    // Other frontends may have changed shared preferences while the window slept.
    mainWindow.on('focus', () => {
        void applySavedNativePreferences().catch((error) => {
            log.warn(`Could not synchronize saved native preferences: ${error.message}`);
        });
    });

    mainWindow.on('close', (event) => {
        if (!app.isQuitting) {
            event.preventDefault();
            mainWindow.hide();
            log.info('Window hidden to tray');
        }
    });
    const stopForSessionEnd = () => {
        void neverStopServicePromise?.then(service => service.shutdown({ preserveIntent: true }))
            .catch(error => log.error('Never Stop session shutdown failed', error));
    };
    mainWindow.on('query-session-end', stopForSessionEnd);
    mainWindow.on('session-end', stopForSessionEnd);
}

function createTray() {
    log.info('Creating system tray...');
    const { iconPath, image } = loadAppIcon({ appRoot: __dirname, nativeImage });
    // Let Windows choose the ICO representation for the current display DPI.
    tray = new Tray(process.platform === 'win32' ? iconPath : image.resize({ width: 22, height: 22 }));
    log.info(`System tray icon loaded: ${iconPath}; size=${JSON.stringify(image.getSize())}`);
    syncTrayMenu();

    tray.on('double-click', () => {
        mainWindow?.show();
        mainWindow?.focus();
        log.info('Window restored via tray double-click');
    });
}

// Before acquiring the singleton lock: a launcher must not hold that lock while
// the independently-created replacement is trying to start.
const gotTheLock = desktopStartup.action === 'continue' && app.requestSingleInstanceLock();

if (updateQuitRelay) {
    relayUpdateQuit(app);
} else if (desktopStartup.action === 'failed') {
    void app.whenReady().then(() => {
        dialog.showErrorBox('Vantage 启动失败', '无法确认独立的 Windows 启动环境。为避免启动器退出时连带关闭 Vantage，本次未继续启动。请从开始菜单重试。');
        app.exit(1);
    });
} else if (desktopStartup.action === 'relaunched' || !gotTheLock) {
    app.quit();
} else {
    neverStopBridge = installNeverStopBridge({
        ipcMain,
        getWebContents: () => mainWindow?.webContents,
        isTrustedDocument: isTrustedRendererDocument,
        getService: () => neverStopService || (neverStopInitError && {
            invoke: async () => { throw neverStopInitError; },
        }),
    });
    neverStopQuitGate = createNeverStopQuitGate({
        getServiceReady: () => neverStopServicePromise?.catch(() => null),
        completeQuit: () => { app.isQuitting = true; app.quit(); },
        reportError: error => {
            app.isQuitting = false;
            log.error('Never Stop shutdown failed', error);
            dialog.showErrorBox('无法结束受管理执行', String(error.message || error));
        },
    });
    const diagnosticsExecutable = app.isPackaged ? resolveBundledBackendExecutable({ env: {} }) : null;
    crashDiagnostics = createCrashDiagnostics({
        dataDir: runtimePaths.dataDir,
        launchIdentity: desktopStartup.identity,
        isSessionAlive: prior => isSessionProcessAlive({
            prior, executablePath: diagnosticsExecutable, dataDir: runtimePaths.dataDir,
            onFailure: reason => log.warn(`Exit diagnostics: ${reason}`),
        }),
        onFailure: reason => log.warn(`Exit diagnostics: ${reason}`),
    });
    crashDiagnostics.startNativeCollector({ app, crashReporter });
    const diagnosticSessionStarted = crashDiagnostics.startSession();
    crashDiagnostics.startPeriodicCleanup();
    crashDiagnostics.installIpc({
        ipcMain,
        getWebContents: () => mainWindow?.webContents,
        isTrustedSender: event => event.senderFrame === mainWindow?.webContents.mainFrame
            && isTrustedRendererDocument(event.senderFrame?.url),
        shell,
    });
    app.on('child-process-gone', (_event, details) => {
        crashDiagnostics.recordExit('child', details);
    });
    process.on('uncaughtExceptionMonitor', () => {
        crashDiagnostics.recordExit('main', { reason: 'crashed' });
    });
    log = createBoundedLogger({
        logFile,
        consoleObject: console,
        stdout: process.stdout,
        stderr: process.stderr,
        pathPrefixes: [
            { prefix: app.getPath('home'), label: '<user-home>' },
            { prefix: app.getPath('userData'), label: '<user-data>' },
            { prefix: runtimePaths.dataDir, label: '<runtime-data>' },
            { prefix: runtimePaths.logDir, label: '<runtime-logs>' },
            { prefix: __dirname, label: '<app-root>' },
            { prefix: projectRoot, label: '<project-root>' },
            {
                prefix: path.dirname(process.execPath),
                label: '<app-executable>',
            },
        ],
    });
    log.cleanup();
    log.info('Vantage Electron starting...');
    if (desktopStartup.identity) log.info(`Independent desktop launch verified: ${JSON.stringify(desktopStartup.identity)}`);
    log.info(`Mode: ${isDev ? 'Development' : 'Production'}`);
    log.info(`Log file: ${logFile}`);
    log.info(`Runtime data dir: ${runtimePaths.dataDir}`);
    if (!crashDiagnostics.getStatus().available || !diagnosticSessionStarted) {
        log.warn('Exit diagnostics unavailable: session initialization failed; no complete exit coverage');
    }
    if (diagnosticSessionStarted && diagnosticsExecutable) {
        void startExitObserver({ diagnostics: crashDiagnostics, dataDir: runtimePaths.dataDir,
            executablePath: diagnosticsExecutable }).then(observer => {
            if (app.isQuitting) return;
            if (observer.status !== 'ready') {
                log.warn('Exit observer unavailable: heartbeat recovery only');
                return;
            }
            log.info(`Exit observer ready: isolation=${observer.isolation}`);
            stopExitObserverHealth = monitorExitObserver({ diagnostics: crashDiagnostics, observer, dataDir: runtimePaths.dataDir,
                onStopped: reason => log.warn(`Exit diagnostics: ${reason}; heartbeat recovery only`) });
        }).catch(() => log.warn('Exit observer unavailable: initialization failed'));
    }

    app.on('second-instance', (_event, _argv, _cwd, data) => {
        if (isUpdateQuitRequest({ platform: process.platform, isPackaged: app.isPackaged, data })) {
            if (!app.isQuitting) {
                log.info('Installer requested graceful Vantage shutdown');
                app.isQuitting = true;
                app.quit();
            }
            return;
        }
        log.info('Second instance detected, focusing existing window');
        if (mainWindow) {
            if (mainWindow.isMinimized()) {
                mainWindow.restore();
            }
            mainWindow.show();
            mainWindow.focus();
        }
    });

    app.whenReady().then(async () => {
        log.info('App ready, initializing...');
        if (process.platform === 'win32' && app.isPackaged) {
            // Match the AppUserModelID assigned to the installer shortcuts.
            app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
        }
        const logGraphicsStatus = () => {
            log.info(`Graphics feature status: ${JSON.stringify(app.getGPUFeatureStatus())}`);
        };
        logGraphicsStatus();
        app.on('gpu-info-update', logGraphicsStatus);
        powerMonitor.on('shutdown', event => {
            event.preventDefault();
            app.isQuitting = true;
            app.quit();
        });
        Menu.setApplicationMenu(null);
        configureMediaPermissionHandler();
        installAppProtocol({
            session: session.defaultSession,
            getWebContents: () => mainWindow?.webContents,
            assetRoot: path.join(__dirname, 'dist'),
            connection: backendConnection,
            waitUntilReady: () => backendReadyPromise,
        });

        const shouldLaunchBundledBackend = runtimePaths.appMode === 'packaged' || app.isPackaged;
        let backendReady;
        let backendFailed;
        if (shouldLaunchBundledBackend) {
            backendReadyPromise = new Promise((resolve, reject) => {
                backendReady = resolve;
                backendFailed = reject;
            });
            // Startup failure is also handled by the error dialog below.
            void backendReadyPromise.catch(() => {});
        }
        createWindow();
        createTray();
        const neverStopPaths = resolveNeverStopPaths({
            runtimePaths,
            appDataDir: app.getPath('appData'),
            userDataDir: app.getPath('userData'),
            env: process.env,
        });
        neverStopServicePromise = createVantageNeverStopService({
            ...neverStopPaths,
            appVersion: app.getVersion(),
            safeStorage,
            desktopNotifications,
            pickDirectory: pickNeverStopDirectory,
            testNotification: testNeverStopNotification,
            onOpen: openNeverStopPage,
            onChange: change => neverStopBridge.broadcast(change),
            onError: error => log.error('Never Stop background error', error),
        }).then(service => {
            neverStopService = service;
            log.info(service.migrated ? 'Never Stop data migrated into Vantage' : 'Never Stop ready');
            if (service.legacyResolved) void retireLegacyStartup({ app }).then(removed => {
                if (removed) log.info('Retired Never Stop standalone login item');
            }).catch(error => log.warn(`Could not retire standalone login item: ${error.message}`));
            return service;
        }).catch(error => {
            neverStopInitError = error;
            log.error('Never Stop initialization failed', error);
            throw error;
        });
        void neverStopServicePromise.catch(() => {});

        if (shouldLaunchBundledBackend) {
            try {
                const notificationToken = randomBytes(32).toString('hex');
                await requestMacosCameraAccess();
                const backendBootstrap = await ensureBundledBackendReady({
                    isDev: false,
                    runtimePaths,
                    env: {
                        ...process.env,
                        VANTAGE_DESKTOP_NOTIFICATION_TOKEN: notificationToken,
                        VANTAGE_DESKTOP_SYSTEM_LOCALE: app.getLocale(),
                    },
                    resourcesPath: process.resourcesPath,
                    platform: process.platform,
                    logger: log,
                    onSpawned: child => {
                        bundledBackendProcess = child;
                        crashDiagnostics.observeBackend(child);
                    },
                });
                bundledBackendProcess = backendBootstrap.process;
                if (!backendBootstrap.process) {
                    log.warn('Exit diagnostics degraded: reused or external backend is not owned by this session; observer covers Electron main only');
                }
                backendReady();
                log.info(
                    backendBootstrap.started
                        ? `Bundled backend started: ${backendBootstrap.executablePath}`
                        : `Bundled backend reused: ${backendBootstrap.reason}`,
                );
                try {
                    await applySavedNativePreferences();
                } catch (error) {
                    log.warn(`Failed to load shared settings from backend: ${error.message}`);
                }
                if (backendBootstrap.started) watchSedentaryNotifications(notificationToken);
                await startRendererCameraFrameBridge();
            } catch (error) {
                backendFailed(error);
                log.error('Bundled backend startup failed', error);
                dialog.showErrorBox(
                    getMainProcessCopy().startupErrorTitle,
                    `Bundled backend startup failed.\n\n${error.message}`,
                );
                app.exit(1);
                return;
            }
        } else {
            log.info('Development Electron flow detected, backend launch remains external');
            watchSedentaryNotifications(process.env.VANTAGE_DESKTOP_NOTIFICATION_TOKEN);
        }

        app.on('activate', () => {
            if (BrowserWindow.getAllWindows().length === 0) {
                createWindow();
            }
        });
    });
}

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        log.info('All windows closed, quitting app');
        app.quit();
    }
});

app.on('before-quit', event => {
    if (neverStopQuitGate && !neverStopQuitGate(event)) {
        app.isQuitting = false;
        return;
    }
    log.info('App quitting...');
    app.isQuitting = true;
    notificationLifetime.abort();
    stopExitObserverHealth();
    crashDiagnostics?.beginShutdown();
    terminateBundledBackendProcess(bundledBackendProcess, {
        platform: process.platform,
        logger: log,
    });
});

// before-quit can be canceled; clear the marker only after graceful exit is final.
app.on('quit', (_event, exitCode) => {
    if (app.isQuitting && exitCode === 0) crashDiagnostics?.markClean();
});
