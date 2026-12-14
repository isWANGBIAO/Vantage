// Production React UI in an isolated Electron session. All data is synthetic;
// no Python backend, camera, provider, user configuration, or external network.
// Run `npm run build` first, then `npm run test:electron-ui`.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, nativeImage, protocol, session } = require('electron');
const { APP_SCHEME, APP_ENTRY_URL, APP_SCHEME_PRIVILEGES, installAppProtocol } = require('../src/utils/appProtocol.cjs');
const { resolveBackendConnection } = require('../src/utils/backendConnection.cjs');
const { createBackendJsonRequester } = require('../src/utils/backendTransport.cjs');

const assetRoot = path.join(__dirname, '..', 'dist');
assert.ok(fs.existsSync(path.join(assetRoot, 'index.html')), 'Build the production frontend before running this smoke test.');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vantage-unified-ui-smoke-'));
app.setPath('userData', path.join(root, 'user-data'));
app.setPath('sessionData', path.join(root, 'session-data'));
app.setPath('crashDumps', path.join(root, 'crashes'));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-background-networking');
if (process.platform === 'linux') {
    app.commandLine.appendSwitch('headless');
    app.commandLine.appendSwitch('ozone-platform', 'headless');
}
protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: APP_SCHEME_PRIVILEGES }]);
app.on('window-all-closed', () => {}); // Reopen the window during interruption tests.

const calls = [];
const errors = [];
const unexpectedRequests = [];
const forbiddenNetwork = [];
const pendingDiagnostics = new Set();
const expectedCancellations = [];
const activeRequests = new Map();
let lastNetworkActivity = 0;
const nativeCalls = { picker: 0, preferences: 0, themes: [] };
let previousInterrupted = true;
let diagnosticsOpenFails = true;
let diagnosticsOpenCalls = 0;
let diagnosticsAvailable = true;
const settings = {
    display_language: 'en-US', theme: 'dark', theme_mode: 'dark',
    launch_at_login: false, action_plan_auto_generate: false,
    action_plan_check_interval_minutes: 0, sleep_chart_mode: 'segments',
};
let onboardingCompleted = false;
const recoveryCase = process.env.VANTAGE_UI_RECOVERY_CASE || 'all';
const runsRecoveryCase = name => recoveryCase === 'all' || recoveryCase === name;
let expectedOnboardingSkip = true;
let window;
let server;
let shuttingDown = false;
let backendConnection;
let smokeSession;
let providerConfig = { version: 2, selected_provider: null, providers: {} };
let inheritedProviderRouteOverride = null;
const pendingDiscoveries = [];
const shoppingPath = '/api/v1/finance/purchase-recommendations';
const pendingShoppingResponses = [];
let holdShoppingLanguage = null;
let englishShoppingReason = 'Synthetic recommendation for reading.';
const activityTimelinePath = '/api/v1/system/activity-timeline';
const syntheticActivity = [
    { name: 'Synthetic focused work', start_minute: 555, end_minute: 600 },
    { name: 'Synthetic recorded walk', start_minute: 825, end_minute: 855 },
];
const syntheticPresence = [
    { start_minute: 570, end_minute: 620 },
    { start_minute: 660, end_minute: 705 },
];
const syntheticPresencePoints = [735.25, 843.5];
const syntheticDiaryPoints = [
    { name: 'Synthetic check-in', minute: 688, kind: 'activity' },
    { name: 'Synthetic appointment', minute: 760, kind: 'activity' },
    { name: 'Synthetic quick note', minute: 760, kind: 'activity' },
];
const readyTimeline = {
    status: 'ready', activities: syntheticActivity, activity_points: syntheticDiaryPoints,
    presence: syntheticPresence, presence_points: syntheticPresencePoints,
};
let timelineFixture = readyTimeline;

function syntheticProviders() {
    return { version: 2, selected_provider: 'alpha', providers: Object.fromEntries(['alpha', 'beta'].map(route => [route, {
        route, name: `${route === 'alpha' ? 'Alpha' : 'Beta'} Provider`, type: 'openai-compatible', enabled: true,
        api_key: '********', base_url: `https://${route}.invalid/v1`, model: `${route}-model`, models: [`${route}-model`],
    }])) };
}
let todayReadFailures = 0;
let todayReadFailuresObserved = 0;
const cameraResponses = [];
let cameraAttempts = 0;
let faceProgress = { status: 'queued', percent: 0 };
let faceProgressReads = 0;
let faceProgressDrops = 0;
let faceProgressDropsObserved = 0;
let sleepPreferenceReadFails = false;
let sleepPreferenceSaveFails = false;
let holdNextSleepPreferenceRead = false;
let holdNextSleepPreferenceSave = false;
let releaseSleepPreferenceRead = null;
let releaseSleepPreferenceSave = null;
let clothingWriteConflicts = false;
let plotsRevision = 1;
let plotsReadFails = false;
// A 4x4 solid-color synthetic JPEG, generated solely for transport tests.
const cameraJpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAEAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDlqKKK9s8M/9k=', 'base64');

const chart = (id, title) => ({
    id, title, summary: [],
    option: {
        animation: false,
        xAxis: { type: 'category', data: ['Day 1', 'Day 2'] },
        yAxis: { type: 'value' },
        series: [{ name: 'Synthetic sample', type: 'line', data: [1, 2] }],
    },
});
function syntheticSleepChart(length = 105, year = 2026) {
    const daily = Array.from({ length }, (_, index) => {
        const date = new Date(Date.UTC(year, 0, 1 + index)).toISOString().slice(0, 10);
        return [date, index >= 65 && index < 80 ? null : 25 + (index % 7) / 10];
    });
    return { id: 'sleep-schedule', title: 'Synthetic sleep chart', summary: [], option: {
        color: ['#ac7ca4', '#5d9e51'], xAxis: { type: 'time' }, yAxis: { min: 12, max: 40, interval: 2 },
        dataZoom: [{ type: 'inside', start: 40, end: 100 }, { type: 'slider', start: 40, end: 100 }],
        series: [ { name: 'Bedtime', type: 'line', data: daily },
            { name: 'Wake Time', type: 'line', data: daily.map(([date, value]) => [date, value === null ? null : value + 8]) } ],
    } };
}
function syntheticRunningCharts() {
    const dates = ['2026-01-12', '2026-01-14', '2026-01-16', '2026-01-19', '2026-01-22', '2026-01-25'];
    const timeChart = (id, title, metrics, summary) => ({
        id, title, summary, formatter: 'generic',
        option: {
            animation: false,
            xAxis: { type: 'time' },
            tooltip: { trigger: 'axis' },
            grid: { top: 72, left: 56, right: 108, bottom: 72, containLabel: true },
            dataZoom: [{ type: 'inside', start: 0, end: 100 }, { type: 'slider', start: 0, end: 100, bottom: 8 }],
            yAxis: metrics.slice(0, id === 'running-hrc' ? 1 : metrics.length).map(([name, _color, _values, range], index) => ({
                type: 'value', name, min: range[0], max: range[1], position: index === 0 ? 'left' : 'right',
                offset: index > 1 ? 64 : 0, inverse: name.includes('配速'),
            })),
            series: metrics.map(([name, color, values], index) => ({
                name, type: 'line', yAxisIndex: id === 'running-hrc' ? 0 : index,
                showSymbol: true, symbolSize: 7, connectNulls: false,
                lineStyle: { color, width: 2.5, type: name.startsWith('Rolling') ? 'dashed' : 'solid' },
                itemStyle: { color, opacity: 1 },
                data: dates.map((date, index) => [date, values[index]]),
            })),
        },
    });
    return [
        timeChart('running', '跑步配速-心率耦合', [
            ['配速 Pace (min/km)', '#4F7CFF', [6.1, 5.7, 5.4, 5.9, 5.8, 5.2], [4.5, 6.5]],
            ['心率 Heart Rate (bpm)', '#F97360', [136, 140, 134, 136, 149, 145], [125, 160]],
            ['距离 Distance (km)', '#3EA37C', [5.2, 6, 5.8, 7.6, 6.3, 8.4], [4, 10]],
        ], [
            { label: '最新配速', value: '5:12 /km' }, { label: '最新距离', value: '8.4 km' },
            { label: '最新心率', value: '145 bpm' },
        ]),
        timeChart('running-form', '跑步技术结构', [
            ['用时 Duration (min)', '#4F7CFF', [31.7, 34, 31, 44.8, 36.5, 43.7], [28, 49]],
            ['步频 Cadence (spm)', '#FF9F43', [157, 163, 166, 165, 164, 168], [150, 176]],
            ['步幅 Stride (m)', '#17A2B8', [1.04, 1.08, 1.11, 1.02, 1.05, 1.15], [0.94, 1.20]],
        ], [
            { label: '最近用时', value: '43:42' }, { label: '平均步频', value: '164 spm' },
            { label: '平均步幅', value: '1.08 m' },
        ]),
        timeChart('running-hrc', 'Heart Rate Cost of Running (HRC)', [
            ['HRC (m/beat)', '#1F7A5A', [1.205, 1.253, 1.382, 1.246, 1.157, 1.326], [1.05, 1.45]],
            ['Rolling HRC (5)', '#83C5A3', [1.205, 1.229, 1.280, 1.272, 1.249, 1.273]],
        ], [
            { label: '最新 HRC', value: '1.326 m/beat' }, { label: '最佳 HRC', value: '1.382 m/beat' },
            { label: '5次均值', value: '1.273 m/beat' },
        ]),
    ];
}
const readFixtures = {
    '/api/v1/clothing/state': { workbook_path: '/synthetic/clothing.xlsx', configured_path: '', revision: 'a'.repeat(64), sheet: 'Sheet1',
        records: [{ row: 2, garment: 'Synthetic jacket', brand: 'Example', style_code: 'DEMO-A', category: '外套', size: 'M', component: '外壳',
            chest_cm: 110, shoulder_cm: 44, length_cm: 70, length_basis: '后肩衣长', sleeve_cm: 60, sleeve_basis: '未知',
            feedback_scope: '整件', shoulder_feedback: '显窄', overall_feedback: 'Synthetic whole garment feedback', record_kind: 'garment', warnings: [] }],
        warnings: [], vision: { ready: true, model: 'synthetic-vision', provider_route: 'Example' } },
    '/api/v1/action-plan/today': {
        exists: true, date: '2026-01-01',
        analysis: { body: 'Synthetic smoke analysis' },
        plan: { body: 'Synthetic smoke action plan' },
    },
    '/api/v1/action-plan/jobs': { jobs: [], active: null },
    '/api/v1/chat/context': {
        base_context_version: 'smoke-empty', context_version: 'smoke-empty',
        has_action_plan_context: false, display_messages: [], messages: [], stats: null,
        preferred_model: null, preferred_provider_route: null, preferred_model_option_id: null,
    },
    '/api/v1/models': { models: [], providers: [], default_model: null },
    '/api/v1/projects/progress': {
        tasks: { pending: [{ project: 'Synthetic project', task: 'Verify the unified workspace' }], completed: [] },
        commits: [], stats: { completion_rate: 0, total_tasks: 1, completed_tasks: 0 },
    },
    '/api/v1/finance/balance-sheet': { sheets: [], summary: {}, source: {} },
    '/api/v1/finance/purchase-recommendations/dismissed': { items: [], count: 0 },
    '/api/v1/plots/data': { charts: [
        syntheticSleepChart(),
        chart('balance', 'Synthetic balance chart'),
        ...syntheticRunningCharts(),
        {
            id: 'breaststroke', title: '蛙泳趋势', summary: [
                { label: '最近蛙泳距离', value: '500 m' }, { label: '最近蛙泳配速', value: '2:30 /100 m' },
                { label: '最近蛙泳心率', value: '143 bpm' },
                { label: '最新 HRC', value: '0.274 m/beat' },
            ],
            option: {
                xAxis: { type: 'category', boundaryGap: true, data: ['2026-01-08', '2026-01-14', '2026-01-18 #1', '2026-01-18 #2'] },
                yAxis: [
                    { type: 'value', name: '距离 (m)', min: 450, max: 850 },
                    { type: 'value', name: '配速 (min/100 m)', min: 2, max: 4, inverse: true },
                    { type: 'value', name: '心率 (bpm)', min: 130, max: 160, offset: 62 },
                    { type: 'value', name: 'HRC (m/beat)', min: 0.18, max: 0.34, position: 'left', offset: 74 },
                ],
                tooltip: { trigger: 'axis' },
                dataZoom: [
                    { type: 'inside', xAxisIndex: 0, start: 0, end: 100 },
                    { type: 'slider', xAxisIndex: 0, start: 0, end: 100, bottom: 8 },
                ],
                series: [
                    ['距离 (m)', '#2F6FED', [['2026-01-08', 700], ['2026-01-14', 600], ['2026-01-18 #1', 800], ['2026-01-18 #2', 500]]],
                    ['配速 (min/100 m)', '#F28E2B', [['2026-01-08', 2.4], ['2026-01-14', 2.8], ['2026-01-18 #1', 3.5], ['2026-01-18 #2', 2.5]]],
                    ['心率 (bpm)', '#E15759', [['2026-01-08', 138], ['2026-01-14', 148], ['2026-01-18 #1', 143], ['2026-01-18 #2', 146]]],
                    ['HRC (m/beat)', '#B07AA1', [['2026-01-08', 0.302], ['2026-01-14', 0.2413], ['2026-01-18 #1', 0.1998], ['2026-01-18 #2', 0.274]]],
                ]
                    .map(([name, color, data], yAxisIndex) => ({
                        name, type: 'line', showSymbol: true, smooth: false, connectNulls: false, yAxisIndex, data,
                        lineStyle: { color, width: 2.5 },
                        itemStyle: { color, opacity: 1 },
                    })),
            },
        },
    ], warnings: [{
        id: 'synthetic-running-form-warning', title: 'Synthetic running form diagnostic',
        message: 'Synthetic cue for routing to running form.', affected_chart_ids: ['running-form'],
    }] },
    '/api/v1/system/logs': { logs: ['INFO Synthetic unified UI smoke is ready'] },
    '/api/v1/system/status': { camera_online: false, show_person_box: false, camera_frame_dark: false },
    '/api/v1/system/statistics': { cpu_usage: 12, cpu_temperature_c: null, gpu_temperature_c: 52.3, memory_used_gb: 1, memory_percent: 25, disk_free_gb: 100 },
    '/api/v1/media/latest': { photo: null, screenshot: null },
    '/api/v1/system/air-quality': { aqi: null, city: 'Location unavailable', level: 'Unavailable', color: '#b2bec3', status: 'unavailable', lat: null, lon: null },
    '/api/v1/health/sedentary': { status: 'active', detection_status: 'unknown', is_sitting: false, duration_minutes: 0, duration_seconds: 0, away_duration_seconds: 0, active_timer: 'none', threshold_minutes: 60 },
    '/api/v1/face/report': { error: 'No report generated' },
    '/api/v1/face/live': { camera_online: false, points: [], window_seconds: 60 },
    '/api/v1/face/local-status': { ready: false, method: 'onnx', message: 'Synthetic local environment is not configured' },
    '/api/v1/body-analysis/status': { status: 'disabled', last_report_available: false },
    '/api/v1/usage': { summary: {}, sources: [], sessions: [] },
};
const fixtureStatus = {};
if (runsRecoveryCase('aqi')) {
    readFixtures['/api/v1/system/air-quality'] = { aqi: 62, city: 'Synthetic city', level: 'Moderate', color: '#aaa', status: 'ready' };
}
if (runsRecoveryCase('finance-unavailable')) {
    readFixtures['/api/v1/finance/balance-sheet'] = {
        status: 'unavailable', source: { available: false, path: '/synthetic/private/Balance Sheet.xlsx' },
        error: 'File not found: /synthetic/private/Balance Sheet.xlsx',
    };
    readFixtures['/api/v1/plots/data'].charts[1] = { id: 'balance', title: 'Synthetic balance chart', empty: true, error: 'Synthetic balance validation failed', summary: [] };
}

function onboardingState() {
    return {
        completed: onboardingCompleted, displayLanguage: settings.display_language,
        launchAtLogin: false, providerConfigured: false, migrationCompleted: false, legacyRoot: null,
    };
}

function settingsState() {
    const route = inheritedProviderRouteOverride || [providerConfig.selected_provider, ...Object.keys(providerConfig.providers)]
        .find(route => providerConfig.providers[route]?.enabled !== false && providerConfig.providers[route]?.api_key && providerConfig.providers[route]?.base_url);
    const inherited = providerConfig.providers[route];
    return { settings: { ...settings }, provider: providerConfig, inherited_ai_provider: inherited ? {
        route, name: inherited.name || route, type: inherited.type || 'openai-compatible', base_url: inherited.base_url, has_api_key: true,
    } : null, runtime_paths: {}, migration: {} };
}

function syntheticShoppingRecommendations(language, regenerate) {
    const english = language === 'en-US';
    const recommendation = english
        ? { name: 'Synthetic desk lamp', reason: englishShoppingReason }
        : { name: '合成台灯', reason: regenerate ? '重新生成的中文建议。' : '方便阅读的中文建议。' };
    return {
        status: 'ready', output_language: language, cache_key: `synthetic-${language}`,
        from_cache: !regenerate, dismissed_count: 0,
        recommendation_groups: runsRecoveryCase('purchase-restore') || runsRecoveryCase('purchase-language') || recoveryCase === 'expanded' ? [{
            key: 'practical', title: english ? 'Synthetic practical' : '合成实用建议', items: [recommendation],
        }] : [],
    };
}

async function serveFixture(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const { pathname, searchParams } = url;
    const body = [];
    for await (const chunk of req) body.push(chunk);
    const payload = body.length ? JSON.parse(Buffer.concat(body).toString()) : undefined;
    calls.push({ method: req.method, pathname, query: Object.fromEntries(searchParams), ...(payload ? { payload } : {}) });
    if (req.method === 'GET' && pathname === '/api/v1/camera/stream' && runsRecoveryCase('camera-preview')) {
        cameraAttempts++;
        res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame', 'Cache-Control': 'no-store' });
        res.flushHeaders();
        cameraResponses.push(res);
        if (cameraAttempts <= 2) res.socket.destroy();
        return; // Intentionally controlled TCP multipart stream, not a mocked DOM event.
    }
    if (req.method === 'GET' && pathname === '/api/v1/face/progress' && runsRecoveryCase('face-progress')) {
        faceProgressReads++;
        if (faceProgressDrops > 0) {
            faceProgressDrops--;
            faceProgressDropsObserved++;
            req.socket.destroy();
        } else res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(faceProgress));
        return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET' && pathname === '/api/v1/action-plan/today' && todayReadFailures > 0) {
        todayReadFailures--;
        todayReadFailuresObserved++;
        res.end('{'); // A transient, fully consumed invalid backend response.
        return;
    }
    if (req.method === 'GET' && pathname === '/api/v1/action-plan/jobs/synthetic-recovery/events') {
        res.setHeader('Content-Type', 'application/x-ndjson');
        res.end(`${JSON.stringify({ sequence: 1, log: 'STREAM_ANALYSIS_CONTENT:"Synthetic incomplete progress"' })}\n`);
        return;
    }
    let result;
    if (req.method === 'GET' && pathname === '/api/v1/settings') {
        if (sleepPreferenceReadFails) { res.writeHead(503).end(JSON.stringify({ error: 'Synthetic preference read failed' })); return; }
        result = settingsState();
        if (holdNextSleepPreferenceRead) {
            holdNextSleepPreferenceRead = false;
            // Return the old read snapshot even if a newer preference is saved
            // while the earlier response is still in flight.
            await new Promise(resolve => { releaseSleepPreferenceRead = resolve; });
        }
    }
    else if (req.method === 'GET' && pathname === '/api/v1/settings/display-language') result = { display_language: settings.display_language };
    else if (req.method === 'GET' && pathname === '/api/v1/onboarding') result = onboardingState();
    else if (req.method === 'PUT' && pathname === '/api/v1/settings') {
        if (sleepPreferenceSaveFails && payload.sleep_chart_mode) {
            res.writeHead(503).end(JSON.stringify({ error: 'Synthetic preference save failed' })); return;
        }
        if (holdNextSleepPreferenceSave && payload.sleep_chart_mode) {
            holdNextSleepPreferenceSave = false;
            await new Promise(resolve => { releaseSleepPreferenceSave = resolve; });
        }
        Object.assign(settings, payload);
        if (payload.provider_config) providerConfig = payload.provider_config;
        result = settingsState();
    } else if (req.method === 'POST' && pathname === '/api/v1/models/discover') {
        result = await new Promise(resolve => pendingDiscoveries.push(resolve));
    } else if (req.method === 'POST' && pathname === '/api/v1/providers/models/discover') {
        result = { models: ['synthetic-voice'] };
    } else if (req.method === 'PUT' && pathname === '/api/v1/settings/display-language') {
        settings.display_language = payload.display_language;
        result = { display_language: settings.display_language };
    } else if (req.method === 'POST' && pathname === '/api/v1/onboarding/complete') {
        assert.equal(payload.skip_chat_setup, expectedOnboardingSkip, 'Onboarding must submit the current provider setup choice.');
        assert.equal(payload.import_legacy_data, false, 'The smoke must not import user data.');
        assert.equal(payload.launch_at_login, false);
        assert.equal(payload.api_key, expectedOnboardingSkip ? '' : 'synthetic-provider-key');
        assert.equal(payload.legacy_root, '');
        onboardingCompleted = true;
        result = {
            completed: true, launchAtLogin: false, providerConfigured: false,
            migration: { imported: false, completed: false, sourcePath: null },
            settings: { display_language: settings.display_language, theme: settings.theme, theme_mode: settings.theme_mode, launch_at_login: false },
            provider: { selected_provider: null, providers: [] },
        };
    } else if (req.method === 'POST' && pathname === '/api/v1/face/analyze' && runsRecoveryCase('face-progress')) result = { status: 'started' };
    else if (req.method === 'POST' && pathname === '/api/v1/plots/refresh') { plotsRevision++; result = { ok: true }; }
    else if (req.method === 'POST' && pathname === '/api/v1/clothing/extract') {
        assert.ok(payload.image_data_url.startsWith('data:image/'));
        assert.equal(payload.provider_route, readFixtures['/api/v1/clothing/state'].vision.provider_route);
        assert.equal(payload.model, readFixtures['/api/v1/clothing/state'].vision.model);
        result = { records: [{ ...readFixtures['/api/v1/clothing/state'].records[0], row: null,
            overall_feedback: '', feedback_scope: '未知', shoulder_feedback: '', measurement_source: 'Synthetic size chart' }], warnings: ['Synthetic extraction requires review'], model: 'synthetic-vision' };
    } else if (req.method === 'POST' && pathname === '/api/v1/clothing/compare') {
        assert.equal(payload.confirmed, true);
        assert.equal(payload.revision, readFixtures['/api/v1/clothing/state'].revision);
        result = { summary: 'Synthetic local comparison retains unknown fit', matches: [], unknowns: ['Synthetic missing fit evidence'], warnings: [] };
    } else if (req.method === 'POST' && pathname === '/api/v1/clothing/records') {
        assert.equal(payload.confirmed, true);
        if (clothingWriteConflicts) { res.writeHead(409).end(JSON.stringify({ detail: { code: 'workbook_changed', message: 'Synthetic concurrent edit' } })); return; }
        assert.equal(payload.expected_revision, readFixtures['/api/v1/clothing/state'].revision);
        const state = readFixtures['/api/v1/clothing/state'];
        for (const record of payload.records) {
            if (record.row) Object.assign(state.records.find(item => item.row === record.row), record);
            else state.records.push({ ...record, row: state.records.length + 2, record_kind: 'garment' });
        }
        state.revision = 'b'.repeat(64);
        result = state;
    }
    else if ((req.method === 'GET' && pathname === shoppingPath)
        || (req.method === 'POST' && pathname === `${shoppingPath}/regenerate`)) {
        const regenerate = req.method === 'POST';
        const language = regenerate ? payload?.output_language : searchParams.get('output_language');
        assert.ok(language === 'en-US' || language === 'zh-CN', 'Shopping requests must specify their output language.');
        if (!regenerate && language === holdShoppingLanguage) {
            await new Promise(resolve => pendingShoppingResponses.push(resolve));
        }
        result = syntheticShoppingRecommendations(language, regenerate);
    }
    else if (req.method === 'POST' && pathname === '/api/v1/finance/purchase-recommendations/dismiss') {
        const item = { ...payload.item, id: 1, group_key: payload.group_key, cache_key: payload.cache_key };
        readFixtures['/api/v1/finance/purchase-recommendations/dismissed'] = { items: [item], count: 1 };
        result = { ok: true, item, count: 1 };
    } else if (req.method === 'DELETE' && pathname === '/api/v1/finance/purchase-recommendations/dismissed/1') {
        readFixtures['/api/v1/finance/purchase-recommendations/dismissed'] = { items: [], count: 0 };
        result = { ok: true, count: 0 };
    } else if (req.method === 'GET' && pathname === '/api/v1/plots/data') {
        const revision = plotsRevision.toString(16).padStart(64, '0');
        if (plotsReadFails) {
            res.statusCode = 503;
            result = { error: 'Synthetic transient workbook read failure' };
        } else result = new URL(req.url, 'http://127.0.0.1').searchParams.get('known_revision') === revision
            ? { unchanged: true, source_revision: revision }
            : { ...readFixtures[pathname], source_revision: revision };
    } else if (req.method === 'GET' && pathname === activityTimelinePath) {
        const day = new Date();
        const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map(value => String(value).padStart(2, '0')).join('-');
        const selected = searchParams.get('date');
        result = selected === '2001-02-03'
            ? { date: selected, status: 'ready', activity_points: [], presence_points: [], activities: [], presence: [] }
            : selected && selected !== date
            ? { date: selected, status: 'ready', activity_points: [], presence_points: [],
                activities: [{ name: 'Synthetic shower', start_minute: 63, end_minute: 83 }],
                presence: [{ start_minute: 51, end_minute: 65 }] }
            : { date, ...timelineFixture };
    } else if (req.method === 'GET' && Object.hasOwn(readFixtures, pathname)) {
        res.statusCode = fixtureStatus[pathname] || 200;
        result = readFixtures[pathname];
    }
    else {
        unexpectedRequests.push(`${req.method} ${pathname}`);
        res.statusCode = 404;
        result = { error: 'No synthetic fixture for this request' };
    }
    res.end(JSON.stringify(result));
}

async function checkErrors() {
    await Promise.all([...pendingDiagnostics]);
    assert.deepEqual(errors, [], 'Renderer errors');
    assert.deepEqual(unexpectedRequests, [], 'Unexpected backend requests');
    assert.deepEqual(forbiddenNetwork, [], 'Unexpected non-local renderer requests');
}

async function waitForFixture(label, predicate) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
        await checkErrors();
        if (predicate()) return;
        await delay(25);
    }
    throw new Error(`Timed out waiting for synthetic backend: ${label}`);
}

function sendCameraFrame(response, { jpeg = cameraJpeg, includeContentLength = true } = {}) {
    assert.ok(response && !response.destroyed, 'A current multipart transport must be open');
    const write = () => {
        if (response.destroyed) return;
        response.write(`--frame\r\nContent-Type: image/jpeg\r\n${includeContentLength ? `Content-Length: ${jpeg.length}\r\n` : ''}\r\n`);
        response.write(jpeg);
        response.write('\r\n');
    };
    write();
    const timer = setInterval(write, 100);
    response.once('close', () => clearInterval(timer));
}

async function evaluate(fn, ...args) {
    return window.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`);
}

async function waitFor(label, fn, ...args) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
        await checkErrors();
        if (await evaluate(fn, ...args)) return;
        await delay(50);
    }
    const text = await evaluate(() => document.body.innerText.slice(0, 2500));
    const imageState = await evaluate(() => [...document.querySelectorAll('img')].map(image => ({ src: image.src, width: image.naturalWidth, complete: image.complete })));
    throw new Error(`Timed out waiting for ${label}\n${text}\nImages: ${JSON.stringify(imageState)}; camera attempts: ${cameraAttempts}`);
}

function paintedPlotColors(selector, colors, minimum = 80) {
    const canvas = document.querySelector(selector);
    if (!canvas) return false;
    // Ignore the legend and the zoom bar, whose colors could falsely pass the check.
    const top = Math.round(canvas.height * 0.23);
    const height = Math.round(canvas.height * 0.54);
    const pixels = canvas.getContext('2d').getImageData(0, top, canvas.width, height).data;
    const counts = colors.map(() => 0);
    for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 220) continue;
        colors.forEach(([r, g, b], at) => {
            if (Math.abs(pixels[i] - r) < 3 && Math.abs(pixels[i + 1] - g) < 3
                && Math.abs(pixels[i + 2] - b) < 3) counts[at] += 1;
        });
    }
    return counts.every(count => count >= minimum);
}

async function click(selector, text = null) {
    await waitFor(`click target ${selector} ${text || ''}`, (selector, text) => [...document.querySelectorAll(selector)]
        .some(node => node.getClientRects().length && !node.disabled && (text === null || node.textContent.trim() === text)), selector, text);
    await evaluate((selector, text) => {
        const node = [...document.querySelectorAll(selector)].find(node => node.getClientRects().length && !node.disabled
            && (text === null || node.textContent.trim() === text));
        if (!node) throw new Error('Click target disappeared');
        node.click();
    }, selector, text);
}

async function expectStep(number) {
    await waitFor(`onboarding step ${number}`, number => document.querySelector('.onboarding-step-card[aria-current="step"] .onboarding-step-index')?.textContent === String(number), number);
}

async function createWindow() {
    window = new BrowserWindow({
        show: false, width: 1440, height: 1000, enableLargerThanScreen: true,
        webPreferences: {
            session: smokeSession, preload: path.join(__dirname, '..', 'preload.cjs'),
            offscreen: true, backgroundThrottling: false,
            sandbox: true, contextIsolation: true, nodeIntegration: false,
        },
    });
    const contents = window.webContents;
    contents.on('console-message', details => {
        // JavaScript console errors are classified below with their original
        // exception objects. This event also catches resource/security errors.
        const expectedCameraFailure = runsRecoveryCase('camera-preview') && details.sourceId.includes('/api/v1/camera/stream')
            && details.message.startsWith('Failed to load resource:');
        const expectedPlotFailure = plotsReadFails && details.sourceId.includes('/api/v1/plots/data')
            && details.message.startsWith('Failed to load resource:');
        const expectedSleepPreferenceFailure = (sleepPreferenceReadFails || sleepPreferenceSaveFails)
            && details.sourceId.endsWith('/api/v1/settings') && details.message.startsWith('Failed to load resource:');
        if (!shuttingDown && details.level === 'error' && !details.message.startsWith('Failed to load model list:')
            && !expectedCameraFailure && !expectedPlotFailure && !expectedSleepPreferenceFailure) {
            errors.push(`${details.message} (${details.sourceId}:${details.lineNumber})`);
        }
    });
    contents.on('preload-error', (_event, _preload, error) => errors.push(`Preload: ${error.message}`));
    contents.on('render-process-gone', (_event, details) => {
        if (!shuttingDown) errors.push(`Renderer exited: ${details.reason}`);
    });
    contents.on('did-fail-load', (_event, code, description, url) => {
        if (code !== -3) errors.push(`Load failed: ${description} ${url}`);
    });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Observe exceptions before the production bundle runs, including rejected
    // promises. No test hook or replacement bridge is injected into the UI.
    console.log('STAGE new isolated window');
    contents.debugger.attach('1.3');
    contents.debugger.on('message', (_event, method, params) => {
        if (!shuttingDown && method === 'Runtime.exceptionThrown') {
            errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
        }
        if (method === 'Network.requestWillBeSent') {
            activeRequests.set(`${contents.id}:${params.requestId}`, params.request.url.startsWith('data:') ? 'inline data preview' : params.request.url);
            lastNetworkActivity = Date.now();
        } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
            activeRequests.delete(`${contents.id}:${params.requestId}`);
            lastNetworkActivity = Date.now();
        }
        if (!shuttingDown && method === 'Runtime.consoleAPICalled' && params.type === 'error'
            && params.args[0]?.value === 'Failed to load model list:') {
            const diagnostic = (async () => {
                const exception = params.args[1];
                const result = exception?.objectId ? await contents.debugger.sendCommand('Runtime.callFunctionOn', {
                    objectId: exception.objectId,
                    functionDeclaration: 'function () { return { name: this.name, message: this.message }; }',
                    returnByValue: true,
                }) : null;
                if (result?.result.value?.name === 'AbortError') {
                    // Existing ActionPlan logs its cancelled model request when
                    // display-language hydration restarts the effect at launch.
                    expectedCancellations.push('ActionPlan model request AbortError');
                } else {
                    errors.push(`Failed to load model list: ${exception?.description || exception?.value || 'unknown error'}`);
                }
            })().catch(error => errors.push(`Console diagnostic failed: ${error.message}`));
            pendingDiagnostics.add(diagnostic);
            void diagnostic.finally(() => pendingDiagnostics.delete(diagnostic));
        }
    });
    const observeRuntime = Promise.all([contents.debugger.sendCommand('Runtime.enable'), contents.debugger.sendCommand('Network.enable')]);
    await window.loadURL(APP_ENTRY_URL);
    await observeRuntime;
    // Headless Ozone may expose a 1x1 physical display. Fix the renderer's
    // desktop viewport without depending on a window manager or user display.
    await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: 1440, height: 1000, screenWidth: 1440, screenHeight: 1000,
        deviceScaleFactor: 1, mobile: false,
    });
    console.log('STAGE production document loaded');
    assert.deepEqual(await evaluate(() => ({ width: innerWidth, height: innerHeight })), { width: 1440, height: 1000 }, 'The production UI must render at desktop size.');
}

async function closeWindow() {
    await waitForNetworkIdle();
    window.webContents.stopPainting();
    if (window.webContents.debugger.isAttached()) window.webContents.debugger.detach();
    await new Promise(resolve => {
        window.once('closed', resolve);
        window.close();
    });
    assert.equal(window.isDestroyed(), true, 'The interrupted window must really close.');
    window = null;
}

async function waitForNetworkIdle() {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
        await checkErrors();
        if (!activeRequests.size && Date.now() - lastNetworkActivity >= 150) return;
        await delay(25);
    }
    throw new Error(`Requests did not settle: ${[...activeRequests].join(', ')}`);
}

async function navigate(hash, selector, text) {
    await click(`.app-nav a[href="#${hash}"]`);
    await waitFor(`${hash} active page`, (hash, selector, text) => {
        const node = document.querySelector(selector);
        return location.hash === `#${hash}`
            && document.querySelector(`.app-nav a[href="#${hash}"]`)?.getAttribute('aria-current') === 'page'
            && [...document.querySelectorAll('.app-nav [aria-current="page"]')].length === 1
            && node?.getClientRects().length > 0 && (!text || node.innerText.includes(text));
    }, hash, selector, text);
    await waitForNetworkIdle();
}

async function selectDisplayLanguage(language) {
    await evaluate(language => {
        const select = document.querySelector('.app-language-select');
        select.value = language;
        select.dispatchEvent(new Event('change', { bubbles: true }));
    }, language);
    await waitForFixture(`saved display language ${language}`, () => settings.display_language === language);
}

function shoppingVisible(title, group, item, reason) {
    const card = document.querySelector('.expense-purchase-card');
    return card?.getClientRects().length > 0
        && card.querySelector('h3')?.textContent === title
        && card.querySelector('.expense-purchase-group h4')?.textContent === group
        && card.querySelector('.expense-purchase-item-head strong')?.textContent === item
        && card.querySelector('.expense-purchase-item')?.textContent.includes(reason);
}

function releaseShoppingResponses() {
    holdShoppingLanguage = null;
    for (const resolve of pendingShoppingResponses.splice(0)) resolve();
}

async function openSettings() {
    await click('.settings-entry-button');
    await waitFor('loaded settings', () => location.hash === '#settings'
        && document.querySelector('.settings-entry-button')?.dataset.active === 'true'
        && document.querySelector('.settings-save-button')?.disabled === false
        && document.querySelector('.settings-page')?.getClientRects().length > 0);
    await waitForNetworkIdle();
}

async function editSettingsInput(label, value) {
    await evaluate((label, value) => {
        const row = [...document.querySelectorAll('.settings-row')].find(node => node.querySelector('.settings-row-label')?.textContent === label);
        const input = row?.querySelector('input');
        if (!input) throw new Error(`Missing settings input ${label}`);
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }, label, value);
    await delay(50);
    await evaluate(label => {
        const input = [...document.querySelectorAll('.settings-row')].find(node => node.querySelector('.settings-row-label')?.textContent === label)?.querySelector('input');
        input?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    }, label);
    await delay(50);
}

async function resetProviderSettings(config = syntheticProviders(), inheritedRoute = null) {
    providerConfig = config;
    inheritedProviderRouteOverride = inheritedRoute;
    await navigate('dashboard', '.dashboard-page', 'System Dashboard');
    await openSettings();
    await click('.settings-sidebar button', 'AI Provider');
}

async function takePendingDiscovery() {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
        if (pendingDiscoveries.length) return pendingDiscoveries.shift();
        await checkErrors();
        await delay(25);
    }
    throw new Error('The synthetic provider discovery request did not arrive');
}

async function pressKey(key, code, windowsVirtualKeyCode) {
    for (const type of ['keyDown', 'keyUp']) {
        await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode });
    }
}

const escapeOverlay = () => pressKey('Escape', 'Escape', 27);

async function checkDeleteDialog() {
    const trigger = '.settings-provider-editor-actions button.danger';
    await click(trigger);
    await waitFor('safe default in delete confirmation', () => document.activeElement.matches('.glass-confirm[open] button:not([data-confirm-action])')
        && document.querySelector('.glass-confirm[open]').innerText.includes('Alpha Provider'));
    await escapeOverlay();
    await waitFor('dismissal returns focus to delete', selector => !document.querySelector('.glass-confirm[open]')
        && document.activeElement.matches(selector), trigger);
    assert.equal(await evaluate(() => document.querySelectorAll('.settings-provider-name').length), 2);
    await click(trigger);
}

async function exerciseProviderSettings() {
    await resetProviderSettings();
    await editSettingsInput('Provider Route', 'alpha-renamed');
    assert.equal(await evaluate(() => document.querySelector('.settings-provider-item.is-active .settings-provider-name')?.textContent), 'Alpha Provider');
    assert.equal(await evaluate(() => [...document.querySelectorAll('.settings-row')].find(row => row.querySelector('.settings-row-label')?.textContent === 'Provider Route')?.querySelector('input')?.value), 'alpha');
    assert.match(await evaluate(() => document.querySelector('.settings-page')?.innerText), /API key/i);
    await editSettingsInput('API Key', 'synthetic-new-alpha');
    await editSettingsInput('Provider Route', 'alpha-renamed');
    await click('.settings-save-button');
    await waitFor('explicit-key route rename saved', () => document.querySelector('.settings-save-status')?.textContent?.includes('Saved') || !document.querySelector('.settings-save-button')?.disabled);
    assert.equal(providerConfig.selected_provider, 'alpha-renamed');
    assert.equal(providerConfig.providers['alpha-renamed'].api_key, 'synthetic-new-alpha');
    assert.equal(Object.hasOwn(providerConfig.providers, 'alpha'), false);
    console.log('PASS provider rename refuses masked credentials and accepts an explicit new key');
    await resetProviderSettings();
    const tree = await window.webContents.debugger.sendCommand('Accessibility.getFullAXTree');
    const controls = tree.nodes.filter(node => ['textbox', 'combobox'].includes(node.role?.value) && !node.ignored);
    for (const name of ['Name', 'Provider Route', 'Base URL', 'API Key', 'Model']) {
        assert(controls.some(node => node.name?.value === name), `Missing accessible settings control ${name}`);
    }
    await click('.settings-icon-button[title="Show API key"]');
    const revealed = await window.webContents.debugger.sendCommand('Accessibility.getFullAXTree');
    assert(revealed.nodes.some(node => node.role?.value === 'textbox' && node.name?.value === 'API Key'));
    console.log('PASS provider controls retain accessible labels, including revealed credentials');
    await evaluate(() => [...document.querySelectorAll('.settings-provider-item')].find(node => node.textContent.includes('Beta Provider')).click());
    await click('.settings-sidebar button', 'Voice Provider');
    assert.match(await evaluate(() => document.querySelector('.settings-section')?.innerText), /Alpha Provider/);
    assert.equal(await evaluate(() => document.querySelector('.settings-section input')?.value), 'https://alpha.invalid/v1');
    await click('.settings-icon-button[title="Refresh Models"]');
    await waitFor('voice discovery completed', () => document.querySelector('.settings-provider-model-select')?.value === 'synthetic-voice');
    await waitForNetworkIdle();
    assert.equal(calls.filter(call => call.pathname === '/api/v1/providers/models/discover').at(-1)?.payload.route, 'alpha');
    for (const incomplete of ['disabled', 'keyless']) {
        const config = syntheticProviders();
        if (incomplete === 'disabled') config.providers.alpha.enabled = false;
        else config.providers.alpha.api_key = '';
        await resetProviderSettings(config);
        await click('.settings-sidebar button', 'Voice Provider');
        assert.match(await evaluate(() => document.querySelector('.settings-section')?.innerText), /Beta Provider/);
        assert.equal(await evaluate(() => document.querySelector('.settings-section input')?.value), 'https://beta.invalid/v1');
    }
    console.log('PASS voice inheritance follows the persisted active provider, not the browsed editor');
    await resetProviderSettings({ version: 2, selected_provider: 'disabled', providers: {
        disabled: { enabled: false },
        10: { name: 'Numeric Ten', api_key: '********', base_url: 'https://ten.invalid/v1', model: 'ten' },
        2: { name: 'Numeric Two', api_key: '********', base_url: 'https://two.invalid/v1', model: 'two' },
    } }, '10');
    await evaluate(() => [...document.querySelectorAll('.settings-provider-item')].find(node => node.textContent.includes('Numeric Two')).click());
    await click('.settings-sidebar button', 'Voice Provider');
    assert.match(await evaluate(() => document.querySelector('.settings-section')?.innerText), /Numeric Ten/);
    assert.equal(await evaluate(() => document.querySelector('.settings-section input')?.value), 'https://ten.invalid/v1');
    console.log('PASS numeric route inheritance uses backend priority despite JavaScript object ordering');
    for (const edit of ['delete', 'endpoint', 'rename']) {
        await resetProviderSettings();
        if (edit === 'rename') await editSettingsInput('API Key', 'synthetic-reentered-key');
        await click('.settings-icon-button[title="Refresh Models"]');
        const respond = await takePendingDiscovery();
        if (edit === 'delete') {
            await checkDeleteDialog();
            await click('.glass-confirm[open] [data-confirm-action]');
        } else if (edit === 'endpoint') await editSettingsInput('Base URL', 'https://changed.invalid/v1');
        else await editSettingsInput('Provider Route', 'alpha-renamed');
        respond({ models: ['late-model'], model_capabilities: { 'late-model': [] } });
        await waitFor('stale discovery settled', () => document.querySelector('.settings-icon-button[title="Refresh Models"]')?.disabled === false);
        await waitForNetworkIdle();
        assert.equal(await evaluate(() => document.querySelector('.settings-provider-model-select')?.value), edit === 'delete' ? 'beta-model' : 'alpha-model');
        if (edit === 'delete') assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.settings-provider-name')].map(node => node.textContent)), ['Beta Provider']);
        if (edit === 'rename') assert.equal(await evaluate(() => document.querySelector('input[aria-label="Provider Route"]')?.value), 'alpha-renamed');
    }
    console.log('PASS late model discovery cannot recreate deleted or overwrite edited providers');
    await resetProviderSettings();
    await click('.settings-icon-button[title="Refresh Models"]');
    const respond = await takePendingDiscovery();
    respond({ models: ['alpha-refreshed'], model_capabilities: { 'alpha-refreshed': ['temperature', 'top_p'] } });
    await waitFor('current provider discovered', () => document.querySelector('.settings-provider-model-select')?.value === 'alpha-refreshed');
    await click('.settings-save-button');
    await waitForNetworkIdle();
    assert.deepEqual(providerConfig.providers.alpha.model_capabilities, { 'alpha-refreshed': ['temperature', 'top_p'] });
    console.log('PASS discovered model capabilities are submitted and survive the saved state');
    await click('.settings-sidebar button', 'General');
}

async function verifyAppearanceSave() {
    await evaluate(() => {
        const slider = document.querySelector('#settings-font-size');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '150');
        slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('#settings-reduce-transparency');
    await waitFor('live preview only', () => getComputedStyle(document.querySelector('.appearance-preview span')).fontSize === '24px'
        && getComputedStyle(document.documentElement).fontSize === '16px');
    await click('.settings-save-button');
    await waitFor('applied appearance', () => document.documentElement.style.fontSize === '150%'
        && document.documentElement.dataset.reduceTransparency === 'true');
    assert.equal(settings.font_size_percent, 150);
    assert.equal(settings.reduce_transparency, true);
}

async function verifyAppearanceReload() {
    await waitFor('saved appearance after reopen', () => document.querySelector('#settings-font-size')?.value === '150'
        && document.querySelector('#settings-reduce-transparency')?.checked
        && getComputedStyle(document.documentElement).fontSize === '24px'
        && getComputedStyle(document.querySelector('.appearance-preview span')).fontSize === '24px'
        && getComputedStyle(document.querySelector('.app-header')).backdropFilter === 'none');
}

async function resetAppearance() {
    await click('.appearance-reset');
    await click('#settings-reduce-transparency');
    await click('.settings-save-button');
    await waitFor('restore default scale', () => document.documentElement.style.fontSize === '100%'
        && document.documentElement.dataset.reduceTransparency === 'false');
    await waitForNetworkIdle();
}

// Use only the isolated fixtures above, including for optional design previews.
async function checkAppearanceLayout(name, width) {
    const { debugger: debug } = window.webContents;
    await debug.sendCommand('Emulation.setDeviceMetricsOverride', {
        width, height: 1000, screenWidth: width, screenHeight: 1000, deviceScaleFactor: 1, mobile: false,
    });
    await evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const layout = await evaluate(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const controls = ['.app-nav-shell', '.app-language-control', '.settings-entry-button', '.theme-toggle'].map(box);
        const rail = box('.app-nav');
        const link = document.querySelector('.app-nav [aria-current]')?.getBoundingClientRect();
        return {
            heights: controls.map(rect => rect.height),
            centers: controls.map(rect => rect.y + rect.height / 2),
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            dashboard: [...document.querySelectorAll('.dashboard-media-card, .dashboard-stat-card')].map(item => {
                const rect = item.getBoundingClientRect();
                return [rect.left, rect.right];
            }),
            quickButtons: [...document.querySelectorAll('.dashboard-quick-button, .dashboard-activity-date, .dashboard-media-privacy')].map(item => item.getBoundingClientRect().height),
            visible: !link || (link.left >= rail.left - 1 && link.right <= rail.right + 1),
            backdrop: getComputedStyle(document.querySelector('.app-header')).backdropFilter,
        };
    });
    console.log('LAYOUT', name, JSON.stringify({ ...layout, dashboard: undefined }));
    await capturePreview(name);
    const spread = values => Math.max(...values) - Math.min(...values);
    assert.ok(spread(layout.heights) < 1, 'Header controls should have matching heights.');
    const twoRows = layout.centers[0] > layout.centers[1] + layout.heights[0];
    assert.ok(spread(layout.centers.slice(twoRows ? 1 : 0)) < 1, 'Header controls must be centered on each row.');
    if (name.startsWith('dashboard') && width >= 1200) {
        const [first, second, third] = layout.dashboard;
        assert.deepEqual(layout.dashboard, [first, second, third, first, second, third, first, second, third]);
        assert.ok(spread(layout.quickButtons) < 1, 'Media, toolbar, and date controls must have the same height.');
    }
    assert.ok(layout.overflow <= 1, 'The viewport must not scroll horizontally.');
    assert.ok(layout.visible, 'The selected page must be visible in the navigation rail.');
    if (settings.reduce_transparency) assert.equal(layout.backdrop, 'none');
}

async function capturePreview(name) {
    const output = process.env.VANTAGE_UI_PREVIEW_DIR;
    if (!output) return;
    await delay(300);
    const image = await window.webContents.capturePage();
    assert.ok(!image.isEmpty());
    fs.writeFileSync(path.join(output, name + '.png'), image.toPNG());
}

async function checkMenu(selector, name, shadow = false) {
    await waitFor(name + ' ready', (selector, shadow) => {
        const root = shadow ? document.querySelector('.never-stop-page-host').shadowRoot : document;
        const select = root.querySelector(selector);
        return select?.matches(':enabled') && select.selectedOptions.length === 1;
    }, selector, shadow);
    const before = await evaluate((selector, shadow) => {
        const root = shadow ? document.querySelector('.never-stop-page-host').shadowRoot : document;
        const select = root.querySelector(selector);
        select.scrollIntoView({ block: 'center', behavior: 'instant' });
        const box = select.getBoundingClientRect();
        return { value: select.value, appearance: getComputedStyle(select).appearance, x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }, selector, shadow);
    assert.equal(before.appearance, 'base-select', name);
    for (const type of ['mousePressed', 'mouseReleased']) {
        await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
            type, x: before.x, y: before.y, button: 'left', clickCount: 1,
        });
    }
    await waitFor(name + ' open', (selector, shadow) => {
        const root = shadow ? document.querySelector('.never-stop-page-host').shadowRoot : document;
        return root.querySelector(selector).matches(':open');
    }, selector, shadow);
    await capturePreview(name);
    const menu = await evaluate((selector, shadow) => {
        const root = shadow ? document.querySelector('.never-stop-page-host').shadowRoot : document;
        const select = root.querySelector(selector);
        const picker = getComputedStyle(select, '::picker(select)');
        const item = select.selectedOptions[0];
        const box = item.getBoundingClientRect();
        return { appearance: picker.appearance, backdrop: picker.backdropFilter, radius: picker.borderRadius,
            visible: box.height > 0 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight };
    }, selector, shadow);
    console.log('MENU', name, JSON.stringify(menu));
    assert.equal(menu.appearance, 'base-select');
    assert.ok(menu.visible);
    if (settings.reduce_transparency) assert.equal(menu.backdrop, 'none');
    await escapeOverlay();
    await waitFor(name + ' unchanged on Escape', (selector, shadow, value) => {
        const root = shadow ? document.querySelector('.never-stop-page-host').shadowRoot : document;
        const select = root.querySelector(selector);
        return !select.matches(':open') && select.value === value;
    }, selector, shadow, before.value);
}

async function checkCalendar(name) {
    await click('button.dashboard-activity-date');
    await waitFor('focused calendar', () => document.activeElement.matches('.dashboard-activity-calendar:popover-open [data-calendar-day][aria-pressed=true]'));
    await capturePreview(name);
    const rect = await evaluate(() => {
        const popover = document.querySelector('.dashboard-activity-calendar');
        const { top, left, bottom, right } = popover.getBoundingClientRect();
        return { top, left, bottom, right, overflow: popover.scrollWidth - popover.clientWidth,
            scroll: popover.scrollHeight - popover.clientHeight, motion: getComputedStyle(popover).animationName,
            visible: top >= 0 && left >= 0 && bottom <= innerHeight && right <= innerWidth };
    });
    console.log('CALENDAR', name, JSON.stringify(rect));
    assert.ok(rect.visible && rect.overflow <= 1 && rect.scroll <= 1, 'All calendar controls must fit in a desktop window.');
    if (name === 'calendar-compact') assert.equal(rect.motion, 'none');
    await pressKey('ArrowLeft', 'ArrowLeft', 37);
    await waitFor('calendar keyboard movement', () => document.activeElement.matches('[data-calendar-day][aria-pressed=false]'));
    await escapeOverlay();
    await waitFor('calendar dismissed', () => !document.querySelector('.dashboard-activity-calendar:popover-open')
        && document.activeElement.matches('button.dashboard-activity-date'));
}

async function checkNeverStopOverlays() {
    await navigate('never-stop', '.never-stop-page-host');
    await waitFor('Never Stop loaded', () => !!document.querySelector('.never-stop-page-host')?.shadowRoot?.querySelector('.sidebar-bottom'));
    const activate = selector => evaluate(selector => {
        const button = document.querySelector('.never-stop-page-host').shadowRoot.querySelector(selector);
        button.focus();
        button.click();
    }, selector);
    const expect = selector => waitFor('Never Stop ' + selector, selector =>
        !!document.querySelector('.never-stop-page-host').shadowRoot.querySelector(selector), selector);
    const dismiss = async () => {
        await escapeOverlay();
        await waitFor('Never Stop overlay closed', () => !document.querySelector('.never-stop-page-host').shadowRoot.querySelector('dialog[open]'));
    };
    await activate('button[aria-label="添加项目"]');
    await expect('dialog.modal:modal select');
    await checkMenu('dialog.modal select', 'never-stop-select', true);
    await expect('dialog.modal:modal');
    await dismiss();
    await activate('.sidebar-bottom button:nth-child(2)');
    await expect('dialog.drawer:modal .toolbar button');
    await activate('dialog.drawer .toolbar button');
    await expect('dialog.drawer #resource-editor');
    await capturePreview('never-stop-resource');
    await dismiss();
    await activate('.sidebar-bottom button:nth-child(3)');
    await expect('dialog.drawer:modal .reminder-time');
    await checkMenu('.time-parts select:first-child', 'never-stop-hour', true);
    await checkMenu('.time-parts select:last-child', 'never-stop-minute', true);
    await dismiss();
}

async function checkInlineDetails() {
    await navigate('body-analysis', '.app-main', 'Body Analysis');
    await checkMenu('form.glass-panel select:has(option[value="onnx"])', 'face-method');
    await click('.app-main nav.glass-segments button', 'Leg Hair');
    await click('.body-quality-disclosure summary');
    await waitFor('record quality detail', () => document.querySelector('.body-quality-disclosure[open]')?.innerText.includes('Synthetic lighting'));
    await evaluate(() => document.querySelector('.body-quality-disclosure').scrollIntoView({ block: 'center' }));
    await capturePreview('body-quality');
    await navigate('expense-sheet', '.expense-sheet', 'Expense Sheet');
    await checkMenu('.expense-purchase-controls select', 'expense-model');
    await checkMenu('.expense-purchase-controls label:nth-of-type(3) select', 'expense-reasoning');
    await click('.expense-purchase-item .expense-purchase-dismiss-button');
    await click('.expense-purchase-show-dismissed');
    await waitFor('dismissed purchase expanded', () => document.querySelector('.expense-purchase-show-dismissed')?.ariaExpanded === 'true'
        && document.querySelector('.expense-purchase-dismissed-list')?.innerText.includes('Synthetic desk lamp'));
    await capturePreview('purchase-details');
    await click('.expense-purchase-show-dismissed');
    await waitFor('dismissed items collapsed', () => document.querySelector('.expense-purchase-dismissed-list')?.hidden);
    await navigate('plots', '.app-main', 'Synthetic sleep chart');
    await click('.plot-warning-toggle');
    await waitFor('additional chart warning', () => document.querySelector('.plot-warning-toggle')?.ariaExpanded === 'true'
        && document.querySelector('.plot-warning-list')?.innerText.includes('Synthetic warning 3'));
    await evaluate(() => document.querySelector('.plot-warning-toggle').scrollIntoView({ block: 'center' }));
    await capturePreview('plot-warnings');
    await click('.plot-warning-toggle');
    await waitFor('chart painted', () => !!document.querySelector('#plot-running canvas'));
    const point = await evaluate(() => {
        const canvas = document.querySelector('#plot-running canvas');
        canvas.scrollIntoView({ block: 'center', behavior: 'instant' });
        const rect = canvas.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await waitFor('chart popover', () => [...document.querySelectorAll('#plot-running .vantage-chart-tooltip')].some(tip =>
        getComputedStyle(tip).visibility === 'visible' && tip.getBoundingClientRect().height > 0 && tip.innerText.includes('HRC')));
    await capturePreview('chart-popover');
}

async function previewExpanded() {
    await createWindow();
    await expectStep(1);
    await checkMenu('select.onboarding-input', 'welcome-language');
    await click('.onboarding-actions button', 'Continue');
    await expectStep(2);
    await checkMenu('select.onboarding-input', 'welcome-provider');
    await closeWindow();

    onboardingCompleted = true;
    previousInterrupted = false;
    providerConfig = syntheticProviders();
    providerConfig.providers.alpha.models.push('Synthetic-' + 'LongModelName'.repeat(10));
    readFixtures['/api/v1/models'].providers = Object.values(providerConfig.providers).map(({ name, route, models }) => ({ name, route, models }));
    readFixtures['/api/v1/models'].default_model = 'alpha-model';
    readFixtures['/api/v1/body-analysis/status'] = { status: 'ready', last_report_available: true };
    readFixtures['/api/v1/body-analysis/report'] = { complete: true, schema_version: 1,
        leg: { records: [{ file_name: 'example.jpg', quality_flags: ['Synthetic lighting'] }], trend: [] } };
    for (const n of [2, 3]) {
        readFixtures['/api/v1/plots/data'].warnings.push({
            id: 'synthetic-' + n, title: 'Synthetic warning ' + n, message: 'Sample diagnostic',
        });
    }
    readFixtures['/api/v1/chat/context'].messages = [{ role: 'user', content: 'Synthetic test message' }];
    Object.assign(settings, { display_language: 'en-US', theme: 'light', theme_mode: 'light' });
    await createWindow();
    await waitFor('toolbar', () => document.querySelectorAll('.app-nav a').length === 9);
    await navigate('dashboard', '.dashboard-page');
    await checkMenu('.app-language-select', 'language-light');
    await checkCalendar('calendar-light');
    await openSettings();
    await click('.settings-sidebar button', 'AI Provider');
    await checkDeleteDialog();
    await capturePreview('provider-confirm');
    await click('.glass-confirm[open] button', 'Cancel');
    await checkMenu('select.settings-provider-model-select', 'provider-model');
    await navigate('system-logs', '.app-main', 'Synthetic unified UI smoke is ready');
    await checkMenu('.glass-panel select:has(option[value="warning"])', 'log-severity');
    await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
    await checkMenu('.action-plan-picker:not(.action-plan-effort) select', 'plan-model');
    await checkMenu('.action-plan-effort select', 'plan-reasoning');
    await checkMenu('.action-plan-panel-bar:has(.plan-chat-title) select', 'chat-model');
    await click('.plan-chat-clear');
    await waitFor('chat confirmation', () => document.querySelector('.glass-confirm[open]')?.innerText.includes('Clear chat history'));
    await capturePreview('chat-confirm');
    await click('.glass-confirm[open] button', 'Cancel');
    assert.ok(!calls.some(call => call.pathname === '/api/v1/chat/context' && call.method === 'DELETE'));
    await navigate('clothing-fit', '.clothing-fit', 'Clothing sizes & fitting evidence');
    for (const part of ['component', 'length_basis', 'sleeve_basis', 'feedback_scope']) {
        await checkMenu('.clothing-fit select[name="' + part + '"]', 'clothing-' + part);
    }
    await click('.clothing-original-disclosure > summary');
    await waitFor('expanded original data', () => !!document.querySelector('.clothing-original-disclosure[open] .disclosure-content'));
    await evaluate(() => document.querySelector('.clothing-original-disclosure').scrollIntoView({ block: 'center' }));
    await capturePreview('clothing-details');
    await click('.theme-toggle');
    await waitFor('dark appearance', () => document.documentElement.dataset.theme === 'dark');
    await checkInlineDetails();
    await checkNeverStopOverlays();
    await openSettings();
    await checkMenu('select.settings-input', 'settings-language');
    await checkMenu('.settings-chinese-font-select', 'font-dark');
    await verifyAppearanceSave();
    await navigate('dashboard', '.dashboard-page');
    await checkAppearanceLayout('dashboard-accessible', 1024);
    await checkMenu('.app-language-select', 'language-large');
    await checkCalendar('calendar-large');
    const debug = window.webContents.debugger;
    await debug.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: 1000, height: 700, screenWidth: 1000, screenHeight: 700, deviceScaleFactor: 1, mobile: false,
    });
    await debug.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await checkCalendar('calendar-compact');
    await checkMenu('.app-language-select', 'language-compact');
    await click('button.dashboard-activity-date');
    await waitFor('calendar reopened', () => !!document.querySelector('[data-calendar-day][aria-pressed=true]'));
    await click('[data-calendar-nav="previous-month"]');
    await waitFor('previous month ready', () => !document.querySelector('[data-calendar-day][aria-pressed=true]'));
    const date = await evaluate(() => document.querySelector('[data-calendar-day]').dataset.calendarDay);
    await click('[data-calendar-day]');
    await waitFor('day selection applies to the timeline', day =>
        !document.querySelector('.dashboard-activity-calendar:popover-open')
        && document.querySelector('.dashboard-activity-timeline')?.dataset.timelineDate === day
        && document.querySelector('.dashboard-activity-segment[data-start-minute="63"]'), date);
    await debug.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    await waitFor('high contrast uses native menus', () => getComputedStyle(document.querySelector('.app-language-select')).appearance !== 'base-select');
    await checkCalendar('calendar-high-contrast');
    console.log('PASS expanded controls, safe dismissal, nested menus, compact layout, accessibility modes and day selection');
    await checkErrors();
}

async function previewAppearance() {
    onboardingCompleted = true;
    previousInterrupted = false;
    providerConfig = syntheticProviders();
    Object.assign(settings, { display_language: 'zh-CN', theme: 'light', theme_mode: 'light' });
    await createWindow();
    await waitFor('toolbar', () => document.querySelectorAll('.app-nav a').length === 9);
    await navigate('dashboard', '.dashboard-page');
    await checkAppearanceLayout('dashboard-light', 1440);
    await checkAppearanceLayout('dashboard-compact', 1000);
    await checkAppearanceLayout('dashboard-expanded', 1440);
    assert.equal(await evaluate(() => document.querySelector('.app-header').dataset.stacked), 'false');
    await openSettings();
    await checkAppearanceLayout('settings-light', 1440);
    await click('.theme-toggle');
    await waitFor('dark appearance', () => document.documentElement.dataset.theme === 'dark');
    await navigate('dashboard', '.dashboard-page');
    await checkAppearanceLayout('dashboard-dark', 1440);
    await selectDisplayLanguage('en-US');
    await click('.theme-toggle');
    await waitFor('English light dashboard', () => document.documentElement.dataset.theme === 'light'
        && document.querySelector('.dashboard-title')?.textContent.includes('System Dashboard'));
    await checkAppearanceLayout('dashboard-english', 1920);
    await openSettings();
    await checkAppearanceLayout('settings-english', 1400);
    await click('.theme-toggle');
    await waitFor('English dark toolbar', () => document.documentElement.dataset.theme === 'dark');
    await checkAppearanceLayout('settings-dark', 1280);
    await verifyAppearanceSave();
    await closeWindow();
    await createWindow();
    await openSettings();
    await verifyAppearanceReload();
    await checkAppearanceLayout('settings-large', 1024);
    await navigate('dashboard', '.dashboard-page');
    await checkAppearanceLayout('dashboard-large', 1280);
    await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
    await checkAppearanceLayout('plan-large', 1280);
    await checkAppearanceLayout('plan-compact', 860);
    await openSettings();
    await resetAppearance();
    await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
    await checkAppearanceLayout('plan-dark', 1440);
    await checkAppearanceLayout('plan-wide', 1920);
    await checkErrors();
}

async function exerciseUi() {
    await createWindow();
    await expectStep(1);
    const security = await evaluate(() => ({
        origin: location.origin, secure: isSecureContext,
        bridge: window.vantagePlatform?.descriptor.kind,
        rendererOrigin: window.vantagePlatform?.descriptor.backend.rendererOrigin,
        node: typeof window.require, process: typeof window.process, oldBridge: typeof window.electronAPI,
        scripts: [...document.scripts].map(script => script.src),
    }));
    assert.equal(security.origin, 'vantage://app');
    assert.equal(security.secure, true);
    assert.equal(security.bridge, 'electron');
    assert.equal(security.rendererOrigin, 'vantage://app');
    assert.equal(security.node, 'undefined');
    assert.equal(security.process, 'undefined');
    assert.equal(security.oldBridge, 'undefined');
    assert.ok(security.scripts.some(url => /^vantage:\/\/app\/assets\/.+\.js$/.test(url)), 'Real production Vite assets must load.');

    // Interrupted onboarding must not mark setup complete or leave stale steps.
    await click('.onboarding-actions button', 'Continue');
    await expectStep(2);
    await closeWindow();
    assert.equal(onboardingCompleted, false);
    await createWindow();
    await expectStep(1);
    await click('.onboarding-actions button', 'Continue');
    await expectStep(2);
    await click('.onboarding-actions button', 'Back');
    await expectStep(1);
    await click('.onboarding-actions button', 'Continue');
    await click('.onboarding-actions button', 'Skip Chat Setup');
    await expectStep(3);
    if (runsRecoveryCase('onboarding-back')) {
        await click('.onboarding-actions button', 'Back');
        await expectStep(2);
        assert.equal(await evaluate(() => [...document.querySelectorAll('.onboarding-input')].some(node => node.disabled)), false,
            'Returning to provider setup after Skip must re-enable its controls.');
        await evaluate(() => {
            for (const [index, value] of [[1, 'https://synthetic.invalid/v1'], [2, 'synthetic-provider-key'], [3, 'synthetic-model']]) {
                const input = document.querySelectorAll('.onboarding-input')[index];
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
                input.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });
        await click('.onboarding-actions button', 'Skip Chat Setup');
        await expectStep(3);
        await click('.onboarding-actions button', 'Back');
        await expectStep(2);
        assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.onboarding-input')].slice(1).map(node => node.value)),
            ['https://synthetic.invalid/v1', 'synthetic-provider-key', 'synthetic-model']);
        await click('.onboarding-actions button', 'Continue');
        await expectStep(3);
        expectedOnboardingSkip = false;
        console.log('PASS skipped provider setup can be resumed without losing fields (#51)');
    }
    await click('.onboarding-inline-actions button', 'Choose Folder');
    await waitFor('cancelled folder picker', () => document.querySelector('.onboarding-inline-note')?.textContent.includes('No folder selected yet.')
        && document.querySelector('.onboarding-checkbox input')?.checked === false);
    assert.equal(nativeCalls.picker, 1);
    await click('.onboarding-actions button', 'Continue');
    await expectStep(4);
    await click('.onboarding-actions button', 'Back');
    await expectStep(3);
    await click('.onboarding-actions button', 'Continue');
    await click('.onboarding-actions button', 'Finish Setup');
    await waitFor('ready unified workspace', () => document.querySelectorAll('.app-nav a').length === 9
        && document.querySelector('.app-main')?.innerText.includes('Synthetic smoke action plan')
        && !document.querySelector('.onboarding-shell'));
    assert.equal(calls.filter(call => call.pathname === '/api/v1/onboarding/complete').length, 1);
    assert.ok(nativeCalls.preferences >= 1, 'Saved onboarding preferences must reach the native bridge.');
    console.log('PASS onboarding interruption, Back, cancelled picker, skip, and finish');

    if (runsRecoveryCase('missing-job')) {
        const job = { id: 'synthetic-recovery', status: 'running', trigger: 'manual', event_cursor: 1 };
        readFixtures['/api/v1/action-plan/jobs/synthetic-recovery'] = job;
        readFixtures['/api/v1/action-plan/jobs'] = { jobs: [job], active: job };
        await waitFor('running job replaces saved view', () => document.querySelector('.app-main')?.innerText.includes('Synthetic incomplete progress'));
        todayReadFailures = 1;
        readFixtures['/api/v1/action-plan/jobs'] = { jobs: [], active: null };
        await waitFor('missing job reports transient saved-view failure', () => document.querySelector('.app-main')?.innerText.includes('Reconnecting to backend status'));
        await waitFor('next healthy poll recovers complete saved plan', () => document.querySelector('.app-main')?.innerText.includes('Synthetic smoke action plan')
            && !document.querySelector('.app-main')?.innerText.includes('Synthetic incomplete progress')
            && !document.querySelector('.app-main')?.innerText.includes('partial output is incomplete')
            && !document.querySelector('.app-main')?.innerText.includes('Reconnecting to backend status'));
        assert.equal(await evaluate(() => [...document.querySelectorAll('.action-plan-copy-button')]
            .filter(button => button.textContent.trim() === 'Copy Reply' && !button.disabled).length), 2,
            'Both restored complete replies must become available for copying.');
        assert.equal(todayReadFailuresObserved, 1);
        assert.equal(calls.some(call => call.method === 'POST' && call.pathname.startsWith('/api/v1/action-plan/jobs')), false,
            'Recovery observes existing work and must not generate or cancel.');
        console.log('PASS missing active job retries a failed saved-plan read (#133)');
    }

    if (runsRecoveryCase('empty-hash')) {
        await navigate('dashboard', '.dashboard-page', 'System Dashboard');
        await evaluate(() => history.back());
        await waitFor('Back restores initial empty-hash page', () => location.hash === ''
            && document.querySelector('.app-nav a[href="#action-plan"]')?.getAttribute('aria-current') === 'page'
            && document.querySelector('.app-main')?.innerText.includes('Synthetic smoke action plan'));
        await evaluate(() => history.forward());
        await waitFor('Forward restores dashboard', () => location.hash === '#dashboard'
            && document.querySelector('.app-nav a[href="#dashboard"]')?.getAttribute('aria-current') === 'page');
        console.log('PASS Back/Forward restores the initial no-hash page (#52)');
    }

    await navigate('dashboard', '.dashboard-page', 'System Dashboard');
    await waitFor('synthetic dashboard data', () => document.querySelector('.dashboard-page')?.innerText.includes('12%'));
    await waitFor('independent CPU/GPU temperatures', () => document.querySelector('.dashboard-stats-grid')?.innerText.includes('CPU temp: Unavailable · GPU temp: 52.3 °C'));
    if (runsRecoveryCase('activity-timeline')) {
        const activity = '.dashboard-activity-segment[data-start-minute="555"]';
        const present = '.dashboard-activity-presence[data-start-minute="660"]';
        const isolatedPoint = '.dashboard-activity-presence-point[data-minute="735.25"]';
        const overlappingPoint = '.dashboard-activity-presence-point[data-minute="843.5"]';
        const diaryPointAtDesk = '.dashboard-activity-diary-point[data-minute="688"]';
        const sameTimeDiaryPoint = '.dashboard-activity-diary-point[data-minute="760"]';
        async function hoverTimelineMinute(minute, selector) {
            const point = await evaluate((minute, selector) => {
                const track = document.querySelector('.dashboard-activity-track').getBoundingClientRect();
                const row = document.querySelector(selector).getBoundingClientRect();
                return { x: Math.round(track.x + track.width * minute / 1440), y: Math.round(row.y + row.height / 2) };
            }, minute, selector);
            await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
        }
        await waitFor('24-hour timeline between the heading and media', () => {
            const timeline = document.querySelector('.dashboard-top-row + .dashboard-activity-timeline + .dashboard-media-grid')?.previousElementSibling;
            const recorded = [...(timeline?.querySelectorAll('.dashboard-activity-segment') || [])];
            const presence = [...(timeline?.querySelectorAll('.dashboard-activity-track > .dashboard-activity-presence') || [])];
            const track = timeline?.querySelector('.dashboard-activity-track')?.getBoundingClientRect();
            return timeline?.dataset.timelineState === 'ready'
                && timeline.querySelector('.dashboard-activity-now')
                && ['00:00', '06:00', '12:00', '18:00', '24:00'].every(tick => timeline.innerText.includes(tick))
                && recorded.map(button => `${button.dataset.startMinute}-${button.dataset.endMinute}`).join(',') === '555-600,825-855'
                && presence.map(button => `${button.dataset.startMinute}-${button.dataset.endMinute}`).join(',') === '570-620,660-705'
                && [...timeline.querySelectorAll('.dashboard-activity-track > .dashboard-activity-presence-point')]
                    .map(button => button.dataset.minute).join(',') === '735.25,843.5'
                && [...timeline.querySelectorAll('.dashboard-activity-track > .dashboard-activity-diary-point')]
                    .map(button => button.dataset.minute).join(',') === '688,760'
                && timeline.querySelectorAll('.dashboard-activity-track').length === 1
                && track?.width > 0 && [...recorded, ...presence].every(button => {
                    const { x, width } = button.getBoundingClientRect();
                    const start = Number(button.dataset.startMinute);
                    const length = Number(button.dataset.endMinute) - start;
                    return Math.abs(x - track.x - track.width * start / 1440) < 2
                        && Math.abs(width - track.width * length / 1440) < 2;
                });
        });
        const hovered = () => {
            const tooltip = document.querySelector('.dashboard-activity-tooltip[role="tooltip"]');
            return tooltip?.getClientRects().length && /Synthetic focused work/.test(tooltip.innerText)
                && /0?9:15/.test(tooltip.innerText) && /10:00/.test(tooltip.innerText) && /45/.test(tooltip.innerText);
        };
        await hoverTimelineMinute(560, activity);
        await waitFor('hover shows activity, start/end, and duration', hovered);
        await waitFor('unmatched part of the activity has no presence detail', () =>
            !document.querySelector('.dashboard-activity-tooltip [data-timeline-detail="presence"]'));
        await hoverTimelineMinute(580, activity);
        await waitFor('partial overlap shows both kinds of detail in one tooltip', () => {
            const tooltip = document.querySelector('.dashboard-activity-tooltip');
            return tooltip?.querySelector('[data-timeline-detail="activity"]')
                && tooltip.querySelector('[data-timeline-detail="presence"]')
                && /At desk/.test(tooltip.innerText) && /09:30/.test(tooltip.innerText) && /10:20/.test(tooltip.innerText);
        });
        await hoverTimelineMinute(665, present);
        await waitFor('green-only segment shows at-desk time and own duration', () => {
            const tooltip = document.querySelector('.dashboard-activity-tooltip');
            return tooltip?.querySelector('[data-timeline-detail="presence"]')
                && !tooltip.querySelector('[data-timeline-detail="activity"]')
                && /At desk/.test(tooltip.innerText) && /11:00/.test(tooltip.innerText) && /11:45/.test(tooltip.innerText)
                && /45 min/.test(tooltip.innerText);
        });
        await hoverTimelineMinute(735.25, isolatedPoint);
        await waitFor('an isolated filename timestamp is a point with no inferred duration', () => {
            const tooltip = document.querySelector('.dashboard-activity-tooltip');
            const point = tooltip?.querySelector('[data-timeline-detail="presence"][data-timeline-point]');
            return point && /At desk/.test(point.innerText) && /12:15:15/.test(point.innerText)
                && !/\b(?:hr|min|sec)\b/.test(point.innerText) && !tooltip.querySelector('[data-timeline-detail="activity"]');
        });
        await hoverTimelineMinute(843.5, overlappingPoint);
        await waitFor('a filename point and overlapping diary activity retain both details', () => {
            const tooltip = document.querySelector('.dashboard-activity-tooltip');
            return tooltip?.querySelector('[data-timeline-detail="presence"][data-timeline-point]')?.innerText.includes('14:03:30')
                && tooltip.querySelector('[data-timeline-detail="activity"]')?.innerText.includes('Synthetic recorded walk');
        });
        await hoverTimelineMinute(688, diaryPointAtDesk);
        await waitFor('a diary dot is untimed in duration and also shows overlapping presence', () => {
            const tooltip = document.querySelector('.dashboard-activity-tooltip');
            const diary = tooltip?.querySelector('[data-timeline-detail="activity"][data-timeline-point]');
            return diary?.innerText.includes('Synthetic check-in') && diary.innerText.includes('11:28')
                && !/\b(?:hr|min|sec)\b/.test(diary.innerText)
                && tooltip.querySelector('[data-timeline-detail="presence"]')?.innerText.includes('At desk');
        });
        await hoverTimelineMinute(760, sameTimeDiaryPoint);
        await waitFor('all same-time diary records remain inspectable', () => {
            const details = [...document.querySelectorAll('.dashboard-activity-tooltip [data-timeline-detail="activity"][data-timeline-point]')];
            return details.length === 2 && details.every(entry => entry.innerText.includes('12:40'))
                && details.some(entry => entry.innerText.includes('Synthetic appointment'))
                && details.some(entry => entry.innerText.includes('Synthetic quick note'));
        });
        await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
        await waitFor('leaving the segment closes its tooltip', () => !document.querySelector('.dashboard-activity-tooltip'));
        await evaluate(selector => document.querySelector(selector).focus({ preventScroll: true }), activity);
        await waitFor('keyboard focus exposes the same activity details', hovered);
        timelineFixture = { status: 'unavailable', activities: [], presence: syntheticPresence, presence_points: syntheticPresencePoints };
        await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
        await navigate('dashboard', '.dashboard-page', 'System Dashboard');
        await waitFor('failed diary source does not blank confirmed presence', () =>
            document.querySelector('.dashboard-activity-timeline')?.dataset.timelineState === 'unavailable'
            && document.querySelectorAll('.dashboard-activity-presence').length === 2
            && document.querySelectorAll('.dashboard-activity-presence-point').length === 2
            && !document.querySelector('.dashboard-activity-segment, .dashboard-activity-diary-point'));
        timelineFixture = { ...readyTimeline, activities: [], presence: [], presence_points: [] };
        await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
        await navigate('dashboard', '.dashboard-page', 'System Dashboard');
        await waitFor('a day with only diary points is not treated as empty', () =>
            document.querySelector('.dashboard-activity-timeline')?.dataset.timelineState === 'ready'
            && document.querySelectorAll('.dashboard-activity-diary-point').length === 2
            && !document.querySelector('.dashboard-activity-segment'));
        timelineFixture = { status: 'ready', activities: [], presence: [], presence_points: [] };
        await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
        await navigate('dashboard', '.dashboard-page', 'System Dashboard');
        await waitFor('a confirmed empty day has no synthetic intervals', () =>
            document.querySelector('.dashboard-activity-timeline')?.dataset.timelineState === 'empty'
            && !document.querySelector('.dashboard-activity-segment, .dashboard-activity-diary-point, .dashboard-activity-presence, .dashboard-activity-presence-point'));
        timelineFixture = readyTimeline;
        await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
        await navigate('dashboard', '.dashboard-page', 'System Dashboard');
        await waitFor('activity data recovers when the source is readable again', () =>
            document.querySelectorAll('.dashboard-activity-segment').length === 2);
        const today = await evaluate(() => document.querySelector('.dashboard-activity-timeline').dataset.timelineDate);
        const previousDay = (iso, days) => {
            const d = new Date(iso + 'T12:00:00Z');
            d.setUTCDate(d.getUTCDate() - days);
            return d.toISOString().slice(0, 10);
        };
        const showsHistory = expected => {
            const card = document.querySelector('.dashboard-activity-timeline');
            return card.dataset.timelineDate === expected && card.dataset.timelineState === 'ready'
                && card.querySelector('.dashboard-activity-segment[data-start-minute="63"][data-end-minute="83"]')
                && card.querySelector('.dashboard-activity-presence[data-start-minute="51"]')
                && !card.querySelector('.dashboard-activity-now, .dashboard-activity-segment[data-start-minute="555"]');
        };
        await click('[data-activity-nav="previous"]');
        await waitFor('both timeline sources change to yesterday and Now is hidden', showsHistory, previousDay(today, 1));
        const dateWheel = await evaluate(() => {
            const r = document.querySelector('[data-activity-date-wheel]').getBoundingClientRect();
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        });
        await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseWheel', ...dateWheel, deltaX: 0, deltaY: -120,
        });
        await waitFor('one wheel notch over date selects one earlier day', showsHistory, previousDay(today, 2));
        assert.equal(await evaluate(() => {
            const event = new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
            return document.querySelector('.dashboard-activity-track').dispatchEvent(event);
        }), true, 'Wheel events over the ruler must remain available for page scrolling');
        await evaluate(date => {
            const input = document.querySelector('input[data-activity-nav="date"]');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, date);
            input.dispatchEvent(new Event('change', { bubbles: true }));
        }, '2001-02-03');
        await waitFor('date picker selects an empty day without old diary or presence', () => {
            const card = document.querySelector('.dashboard-activity-timeline');
            return card.dataset.timelineDate === '2001-02-03' && card.dataset.timelineState === 'empty'
                && !card.querySelector('.dashboard-activity-now, .dashboard-activity-track button');
        });
        await click('[data-activity-nav="today"]');
        await waitFor('return to today restores actual-date evidence and Now', expected => {
            const card = document.querySelector('.dashboard-activity-timeline');
            return card.dataset.timelineDate === expected && card.querySelector('.dashboard-activity-now')
                && card.querySelector('.dashboard-activity-segment[data-start-minute="555"]')
                && !card.querySelector('.dashboard-activity-segment[data-start-minute="63"]');
        }, today);
        console.log('PASS One 24-hour dashboard axis shows diary ranges and points, same-time records, and filename-backed presence');
    }
    if (runsRecoveryCase('aqi')) {
        await waitFor('initial valid AQI', () => document.querySelector('.dashboard-page')?.innerText.includes('Synthetic city - Moderate'));
        fixtureStatus['/api/v1/system/air-quality'] = 503;
        await click('.app-nav a[href="#action-plan"]');
        await click('.app-nav a[href="#dashboard"]');
        await waitFor('AQI failure invalidates old current value', () => !document.querySelector('.dashboard-page')?.innerText.includes('Synthetic city - Moderate')
            && document.querySelector('.dashboard-page')?.innerText.includes('Measurement unavailable'));
        fixtureStatus['/api/v1/system/air-quality'] = 200;
        readFixtures['/api/v1/system/air-quality'] = { aqi: 84, city: 'Recovered city', level: 'Moderate', status: 'ready' };
        await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
        await navigate('dashboard', '.dashboard-page', 'System Dashboard');
        await waitFor('AQI automatically recovers', () => document.querySelector('.dashboard-page')?.innerText.includes('Recovered city - Moderate'));
        console.log('PASS failed AQI is unavailable, then recovers (#85)');
    }
    if (process.env.VANTAGE_UI_SMOKE_SCREENSHOT) {
        await delay(200);
        const screenshot = await window.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
        fs.writeFileSync(process.env.VANTAGE_UI_SMOKE_SCREENSHOT, Buffer.from(screenshot.data, 'base64'));
    }
    if (runsRecoveryCase('camera-preview')) {
        readFixtures['/api/v1/system/status'].camera_online = true;
        await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
        await navigate('dashboard', '.dashboard-page', 'System Dashboard');
        await waitFor('camera device ready but preview hidden', () => document.querySelector('.dashboard-page')?.innerText.includes('Camera hidden for privacy'));
        await click('.dashboard-media-privacy', 'Show media');
        await waitForFixture('first broken TCP camera transport', () => cameraAttempts >= 1);
        assert.equal(await evaluate(() => [...document.querySelectorAll('.dashboard-page div')].some(node => node.textContent.trim() === 'Live')), false,
            'A failed or undecoded transport must not claim Live.');
        await waitForFixture('automatic camera transport retry', () => cameraAttempts >= 3);
        await delay(100); // Let cancelled initial image requests retire before delivering pixels.
        sendCameraFrame(cameraResponses.at(-1));
        await waitFor('decoded multipart image becomes Live', () => document.querySelector('img[alt="Live camera stream"]')?.naturalWidth === 4
            && [...document.querySelectorAll('.dashboard-page div')].some(node => node.textContent.trim() === 'Live'));
        const liveAttempts = cameraAttempts;
        cameraResponses.at(-1).socket.destroy();
        await waitForFixture('live multipart TCP interruption reconnects', () => cameraAttempts > liveAttempts);
        await click('.dashboard-media-privacy', 'Hide media');
        const hiddenAttempts = cameraAttempts;
        await delay(1500);
        assert.equal(cameraAttempts, hiddenAttempts, 'Hidden media must stop automatic transport work.');
        await click('.dashboard-media-privacy', 'Show media');
        await waitForFixture('showing media starts a new transport session', () => cameraAttempts > hiddenAttempts);
        sendCameraFrame(cameraResponses.at(-1));
        await waitFor('reshown preview decodes before Live', () => document.querySelector('img[alt="Live camera stream"]')?.naturalWidth === 4
            && [...document.querySelectorAll('.dashboard-page div')].some(node => node.textContent.trim() === 'Live'));
        await click('.dashboard-media-privacy', 'Hide media');
        const synthetic4k = nativeImage.createFromBitmap(Buffer.alloc(3840 * 2160 * 4, 255), { width: 3840, height: 2160 }).toJPEG(80);
        const before4k = cameraAttempts;
        await click('.dashboard-media-privacy', 'Show media');
        await waitForFixture('4K preview opens a fresh transport', () => cameraAttempts > before4k);
        // Match the real backend: continuous 4K JPEG parts, no part Content-Length.
        sendCameraFrame(cameraResponses.at(-1), { jpeg: synthetic4k, includeContentLength: false });
        await waitFor('decoded-complete 4K preview becomes Live without an overlay', () => {
            const image = document.querySelector('img[alt="Live camera stream"]');
            return image?.naturalWidth === 3840 && image.naturalHeight === 2160 && image.complete
                && !document.querySelector('.camera-preview-recovery')
                && [...document.querySelectorAll('.dashboard-page div')].some(node => node.textContent.trim() === 'Live');
        });
        const healthy4kAttempts = cameraAttempts;
        for (let sample = 0; sample < 4; sample++) {
            await delay(300); // Cross multiple real 500ms lifecycle observations.
            assert.equal(cameraAttempts, healthy4kAttempts, 'Decoded continuous 4K video must not reconnect because img.complete is true.');
            assert.equal(await evaluate(() => Boolean(document.querySelector('.camera-preview-recovery'))), false,
                'The connecting overlay must stay absent while decoded 4K video is live.');
        }
        cameraResponses.at(-1).socket.destroy();
        await waitForFixture('4K TCP interruption still reconnects', () => cameraAttempts > healthy4kAttempts);
        await click('.dashboard-media-privacy', 'Hide media');
        readFixtures['/api/v1/system/status'].camera_online = false;
        await waitForFixture('all hidden camera TCP responses are closed', () => cameraResponses.every(response => response.destroyed));
        console.log('PASS actual multipart TCP reconnects, privacy cleanup and decoded-complete 4K video without stale overlay (#132)');
    }
    await navigate('project-progress', '.project-progress-container', 'Verify the unified workspace');
    await navigate('expense-sheet', '.expense-sheet', 'Expense Sheet');
    if (runsRecoveryCase('finance-unavailable')) {
        await waitFor('HTTP 200 finance unavailable is visible', () => document.querySelector('.expense-state-panel.expense-error-panel')?.textContent.includes('File not found: Balance Sheet.xlsx'));
        assert.equal(await evaluate(() => document.querySelector('.expense-state-panel.expense-error-panel')?.textContent.includes('/synthetic/private')), false,
            'The error notice must retain the reason without expanding the private source path.');
        readFixtures['/api/v1/finance/balance-sheet'] = { status: 'ready', sheets: [], summary: {}, source: { available: true } };
        await click('.expense-toolbar .expense-refresh-button');
        await waitFor('finance retry clears error', () => !document.querySelector('.expense-state-panel.expense-error-panel')
            && document.querySelector('.expense-sheet')?.innerText.includes('Synthetic balance validation failed'));
        console.log('PASS unavailable finance HTTP 200 is shown and retry recovers (#110)');
    }
    if (runsRecoveryCase('purchase-restore')) {
        await waitFor('synthetic purchase card', () => document.querySelector('.expense-purchase-item')?.textContent.includes('Synthetic desk lamp'));
        await click('.expense-purchase-item .expense-purchase-dismiss-button');
        await waitFor('purchase card dismissed', () => !document.querySelector('.expense-purchase-item'));
        await click('.expense-purchase-show-dismissed');
        await waitFor('dismissed card listed', () => document.querySelector('.expense-purchase-dismissed-item')?.textContent.includes('Synthetic desk lamp'));
        const generationCalls = calls.filter(call => call.pathname.endsWith('/regenerate')).length;
        await click('.expense-purchase-dismissed-item .expense-purchase-dismiss-button');
        await waitFor('single restored purchase card visible again', () => document.querySelector('.expense-purchase-item')?.textContent.includes('Synthetic desk lamp')
            && !document.querySelector('.expense-purchase-dismissed-item'));
        assert.equal(calls.filter(call => call.pathname.endsWith('/regenerate')).length, generationCalls, 'Restore must not invoke the model.');
        console.log('PASS restoring one dismissed purchase item returns its card without generation (#84)');
    }
    if (runsRecoveryCase('purchase-language')) {
        const english = ['AI Shopping Ideas', 'Synthetic practical', 'Synthetic desk lamp', 'Synthetic recommendation for reading.'];
        const chinese = ['AI 购物推荐', '合成实用建议', '合成台灯', '方便阅读的中文建议。'];
        await waitFor('English shopping group and recommendation text', shoppingVisible, ...english);
        holdShoppingLanguage = 'zh-CN';
        try {
            await selectDisplayLanguage('zh-CN');
            await waitForFixture('Chinese shopping request', () => pendingShoppingResponses.length > 0);
            await waitFor('previous English suggestion stays visible until Chinese is ready', shoppingVisible, chinese[0], ...english.slice(1));
            releaseShoppingResponses();
            await waitFor('new Chinese shopping group and recommendation text', shoppingVisible, ...chinese);
            assert.equal(await evaluate(() => document.querySelector('.expense-purchase-body')?.lang), 'zh-CN');
            await click('.expense-purchase-actions .expense-refresh-button', '重新生成');
            await waitFor('manual regeneration uses Chinese too', shoppingVisible, ...chinese.slice(0, 3), '重新生成的中文建议。');
            assert.ok(calls.some(call => call.method === 'POST' && call.pathname === `${shoppingPath}/regenerate`
                && call.payload?.output_language === 'zh-CN'), 'Explicit regeneration must share the display language.');
            await selectDisplayLanguage('en-US');
            await waitFor('English text restored without leaving Expense Sheet', shoppingVisible, ...english);

            // A slow result from a superseded language must never replace a newer one.
            holdShoppingLanguage = 'zh-CN';
            await selectDisplayLanguage('zh-CN');
            await waitForFixture('held superseded Chinese request', () => pendingShoppingResponses.length > 0);
            englishShoppingReason = 'Latest English recommendation.';
            const latestEnglish = [...english.slice(0, 3), englishShoppingReason];
            await selectDisplayLanguage('en-US');
            await waitFor('latest English response while Chinese request is held', shoppingVisible, ...latestEnglish);
            releaseShoppingResponses();
            await waitForNetworkIdle();
            assert.equal(await evaluate(shoppingVisible, ...latestEnglish), true, 'A stale Chinese response must not replace English ideas.');
        } finally {
            releaseShoppingResponses();
        }
        console.log('PASS Shopping Ideas follows the display language for both cached loads and regeneration, retaining old cards and rejecting stale responses');
    }
    await navigate('plots', '.app-main', 'Synthetic sleep chart');
    await waitFor('production chart rendering', () => [...document.querySelectorAll('.app-main canvas')].some(canvas => canvas.getClientRects().length && canvas.width > 0));
    await waitFor('one Running card above Breaststroke with active Overview', () => {
        const running = document.querySelector('#plot-running');
        const swimming = document.querySelector('#plot-breaststroke');
        const modes = [...(running?.querySelectorAll('button[aria-pressed]') || [])];
        return running && swimming
            && running.closest('section') === swimming.closest('section')
            && (running.compareDocumentPosition(swimming) & Node.DOCUMENT_POSITION_FOLLOWING)
            && !document.querySelector('#plot-running-form, #plot-running-hrc')
            && running.querySelector('h3')?.textContent.trim() === 'Running'
            && modes.map(button => button.textContent.trim()).join('|') === 'Overview|Running Form|HRC Trend'
            && modes[0].getAttribute('aria-pressed') === 'true'
            && ['5:12 /km', '8.4 km', '145 bpm', '1.326 m/beat'].every(value => running.textContent.includes(value));
    });
    await waitFor('pace, heart rate, distance and HRC painted in Running Overview', paintedPlotColors,
        '#plot-running canvas', [[79, 124, 255], [249, 115, 96], [62, 163, 124], [176, 122, 161]]);
    await click('.app-main button', 'Jump to running-form');
    await waitFor('running form warning jumps to the grouped view and keeps its summaries', () => {
        const running = document.getElementById('plot-running');
        return running?.querySelector('button[aria-pressed="true"]')?.textContent.trim() === 'Running Form'
            && ['43:42', '164 spm', '1.08 m'].every(value => running.textContent.includes(value));
    });
    await waitFor('duration, cadence and stride painted in Running Form', paintedPlotColors,
        '#plot-running canvas', [[79, 124, 255], [255, 159, 67], [23, 162, 184]]);
    await click('#plot-running button', 'HRC Trend');
    await waitFor('grouped HRC Trend keeps raw, best and rolling summaries', () => {
        const running = document.getElementById('plot-running');
        return running?.querySelector('button[aria-pressed="true"]')?.textContent.trim() === 'HRC Trend'
            && ['1.326 m/beat', '1.382 m/beat', '1.273 m/beat'].every(value => running.textContent.includes(value));
    });
    await waitFor('raw and rolling HRC painted without a second canvas', paintedPlotColors,
        '#plot-running canvas', [[31, 122, 90], [131, 197, 163]]);
    await click('#plot-running button', 'Overview');
    await waitFor('group returns to its default Running overview', () =>
        document.querySelector('#plot-running button[aria-pressed="true"]')?.textContent.trim() === 'Overview'
        && document.querySelectorAll('#plot-running canvas').length === 1);
    console.log('PASS grouped Running Overview, Running Form and HRC Trend keep their plotted metrics');
    await waitFor('breaststroke chart and units in Training and Behavior', () => {
        const chart = document.getElementById('plot-breaststroke');
        const canvas = chart?.querySelector('canvas');
        return chart?.closest('section')?.textContent.includes('Training and Behavior')
            && chart.textContent.includes('Breaststroke Trend')
            && chart.textContent.includes('2:30 /100 m')
            && chart.textContent.includes('500 m')
            && chart.textContent.includes('143 bpm')
            && chart.textContent.includes('0.274 m/beat')
            && canvas?.width > 0;
    });
    await waitFor('distance, pace, heart rate and HRC lines on the plot canvas', paintedPlotColors,
        '#plot-breaststroke canvas', [[47, 111, 237], [242, 142, 43], [225, 87, 89], [176, 122, 161]]);
    console.log('PASS all four breaststroke metrics are painted on the chart');
    await navigate('system-logs', '.app-main', 'Synthetic unified UI smoke is ready');
    await navigate('body-analysis', '.app-main', 'Body Analysis');
    await waitFor('active dark-circles subpage', () => {
        const sections = document.querySelector('.app-main nav[aria-label="Body analysis sections"]');
        const selected = sections?.querySelector('button[aria-current="page"]');
        return selected?.textContent.trim() === 'Dark Circles'
            && sections.querySelectorAll('button[aria-current="page"]').length === 1
            && [...document.querySelectorAll('.app-main h2')].some(heading =>
                heading.getClientRects().length > 0 && heading.textContent.trim() === 'Face Dark Circles History');
    });
    await waitFor('dark-circles report response', () => [...document.querySelectorAll('.app-main strong')]
        .some(node => node.getClientRects().length > 0 && node.textContent.trim() === 'No analysis report yet.'));
    assert.ok(calls.some(call => call.method === 'GET' && call.pathname === '/api/v1/face/report'), 'The dark-circles subpage must load its report.');
    if (runsRecoveryCase('face-progress')) {
        await click('.app-main button', 'Analyze Now');
        await waitForFixture('queued face job progress', () => faceProgressReads >= 1);
        assert.equal(await evaluate(() => [...document.querySelectorAll('.app-main button')].find(button => button.textContent.trim() === 'Analyzing...')?.disabled), true);
        faceProgressDrops = 1;
        await waitForFixture('face progress connection interruption', () => faceProgressDropsObserved === 1);
        assert.equal(await evaluate(() => [...document.querySelectorAll('.app-main button')].find(button => button.textContent.trim() === 'Analyzing...')?.disabled), true,
            'A transport failure must not imply that a queued job has stopped.');
        faceProgress = { status: 'running', percent: 40 };
        const reads = faceProgressReads;
        await waitForFixture('healthy running face job progress', () => faceProgressReads > reads);
        assert.equal(await evaluate(() => [...document.querySelectorAll('.app-main button')].find(button => button.textContent.trim() === 'Analyzing...')?.disabled), true,
            'Authoritative running progress must remain active.');
        const reportReads = calls.filter(call => call.pathname === '/api/v1/face/report').length;
        readFixtures['/api/v1/face/report'] = { trend_views: {}, local_analysis: { method: 'onnx', algorithm_version: 'synthetic-recovered', latest_datetime: 'Synthetic recovered report' } };
        faceProgress = { status: 'idle', percent: 0 };
        await waitFor('idle after restart unlocks analysis with explanation', () => [...document.querySelectorAll('.app-main button')]
            .some(button => button.textContent.trim() === 'Analyze Now' && !button.disabled)
            && [...document.querySelectorAll('.app-main [role="status"]')].some(node => node.textContent.includes('no longer running'))
            && document.querySelector('.app-main')?.textContent.includes('Synthetic recovered report'));
        assert.ok(calls.filter(call => call.pathname === '/api/v1/face/report').length > reportReads);
        console.log('PASS queued/transport-failed/running face job stays active, idle unlocks and refreshes report (#134)');
    }
    await navigate('clothing-fit', '.clothing-fit', 'Clothing sizes & fitting evidence');
    await waitFor('clothing history loaded from its only source', () => document.querySelector('.clothing-history')?.textContent.includes('Synthetic jacket')
        && !document.querySelector('.clothing-status')?.textContent.includes('Working'));
    if (runsRecoveryCase('clothing-fit')) {
        const imagePath = path.join(root, 'synthetic-size-chart.jpg');
        fs.writeFileSync(imagePath, cameraJpeg);
        const document = await window.webContents.debugger.sendCommand('DOM.getDocument');
        const upload = await window.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: document.root.nodeId, selector: '.clothing-upload input[type="file"]' });
        await window.webContents.debugger.sendCommand('DOM.setFileInputFiles', { nodeId: upload.nodeId, files: [imagePath] });
        await waitFor('size image selected but not uploaded yet', () => document.querySelector('.clothing-image img')?.complete === true);
        assert.equal(calls.filter(call => call.pathname === '/api/v1/clothing/extract').length, 0);
        await click('.clothing-image button', 'Extract sizes');
        await waitFor('unconfirmed extracted rows', () => document.querySelector('.clothing-extractions')?.textContent.includes('Synthetic jacket'));
        await click('.clothing-extractions button');
        await waitFor('candidate adopted without fitting claims', () => document.querySelector('.clothing-editor input[name="garment"]')?.value === 'Synthetic jacket'
            && document.querySelector('.clothing-editor textarea[name="overall_feedback"]')?.value === '');
        assert.equal(await evaluate(() => [...document.querySelectorAll('.clothing-editor button')].find(button => button.textContent === 'Compare with history')?.disabled), true);
        await click('.clothing-reviewed input');
        await click('.clothing-editor button', 'Compare with history');
        await waitFor('local evidence comparison', () => document.querySelector('.clothing-result')?.textContent.includes('Synthetic local comparison'));
        await evaluate(() => {
            const input = document.querySelector('.clothing-editor textarea[name="overall_feedback"]');
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Synthetic fitting draft');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await waitFor('editing clears prior review and comparison', () => !document.querySelector('.clothing-reviewed input').checked && !document.querySelector('.clothing-result'));
        await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
        await navigate('clothing-fit', '.clothing-fit', 'Clothing sizes & fitting evidence');
        assert.equal(await evaluate(() => document.querySelector('.clothing-editor textarea[name="overall_feedback"]').value), 'Synthetic fitting draft', 'Navigation must not lose unsaved clothing evidence.');
        await click('.clothing-reviewed input');
        clothingWriteConflicts = true;
        await click('.clothing-editor button', 'Append to Excel');
        await waitFor('concurrent workbook edit preserves draft', () => document.querySelector('.clothing-status')?.textContent.includes('Excel is open or the source changed')
            && document.querySelector('.clothing-editor textarea[name="overall_feedback"]').value === 'Synthetic fitting draft');
        const writeCount = calls.filter(call => call.pathname === '/api/v1/clothing/records').length;
        await delay(300);
        assert.equal(calls.filter(call => call.pathname === '/api/v1/clothing/records').length, writeCount, 'A conflicted write must never retry automatically.');
        clothingWriteConflicts = false;
        await click('.clothing-panel button', 'Refresh history (keep draft)');
        await waitFor('refresh keeps candidate and requires review again', () => document.querySelector('.clothing-status')?.textContent.includes('History refreshed')
            && !document.querySelector('.clothing-reviewed input').checked);
        await click('.clothing-reviewed input');
        await click('.clothing-editor button', 'Append to Excel');
        await waitFor('reviewed candidate saved to single source', () => document.querySelector('.clothing-status')?.textContent.includes('Saved to the source Excel')
            && document.querySelector('.clothing-history')?.textContent.includes('Synthetic fitting draft'));
        assert.equal(calls.filter(call => call.pathname === '/api/v1/clothing/extract').length, 1, 'Refresh, comparison and save cannot call the model.');
        assert.equal(await evaluate(() => document.querySelectorAll('.clothing-history tbody tr').length), 2);
        await click('.clothing-history button', 'View / add feedback');
        await waitFor('historical measurements stay read only', () => document.querySelector('.clothing-editor input[name="garment"]').readOnly
            && document.querySelector('.clothing-editor input[name="chest_cm"]').readOnly
            && document.querySelector('.clothing-editor select[name="component"]').disabled);
        assert.equal(await evaluate(() => document.querySelector('.clothing-editor textarea[name="overall_feedback"]').value), 'Synthetic whole garment feedback');
        await evaluate(() => {
            const input = document.querySelector('.clothing-editor textarea[name="mobility_feedback"]');
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Synthetic movement unknown');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await click('.clothing-reviewed input');
        await click('.clothing-editor button', 'Update feedback on this row only');
        await waitFor('feedback update does not append another garment', () => document.querySelector('.clothing-status')?.textContent.includes('Saved to the source Excel'));
        assert.equal(readFixtures['/api/v1/clothing/state'].records.length, 2);
        assert.equal(readFixtures['/api/v1/clothing/state'].records[0].chest_cm, 110);
        assert.equal(readFixtures['/api/v1/clothing/state'].records[0].mobility_feedback, 'Synthetic movement unknown');
        if (process.env.VANTAGE_UI_CAPTURE_CLOTHING === '1') {
            await evaluate(() => document.querySelector('.clothing-fit').scrollIntoView({ block: 'start' }));
            await delay(250);
            const capture = path.join(os.tmpdir(), `vantage-clothing-preview-${Date.now()}.png`);
            fs.writeFileSync(capture, (await window.webContents.capturePage()).toPNG());
            console.log('CAPTURE clothing', capture);
        }
        console.log('PASS clothing screenshot review, local comparison, navigation draft retention, conflict safety and explicit workbook save');
    }
    await click('.app-nav a[href="#never-stop"]');
    await waitFor('Never Stop embedded page', () => location.hash === '#never-stop'
        && document.querySelector('.never-stop-page-host')?.shadowRoot?.querySelector('.brand')?.textContent.includes('Never Stop'));
    await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
    console.log('PASS all nine primary pages including clothing and embedded Never Stop');
    await waitFor('previous interrupted session notice', () => document.querySelector('.crash-diagnostics-notice')?.textContent.includes('previous session'));
    await click('.crash-diagnostics-notice button', 'Open crash records');
    await waitFor('safe diagnostics open failure', () => document.querySelector('.crash-diagnostics-notice')?.textContent.includes('Could not open'));
    diagnosticsOpenFails = false;
    await click('.crash-diagnostics-notice button', 'Open crash records');
    await waitFor('diagnostics error cleared', () => !document.querySelector('.crash-diagnostics-notice')?.textContent.includes('Could not open'));
    assert.equal(diagnosticsOpenCalls, 2);
    await click('.crash-diagnostics-notice button', 'Dismiss');
    await waitFor('notice dismissed without blocking workspace', () => !document.querySelector('.crash-diagnostics-notice') && document.querySelectorAll('.app-nav a').length === 9);
    previousInterrupted = false;

    // Settings is a page, not a dialog. Navigation is its close/cancel path:
    // unmounting without Save must discard edits, including after Back/Forward.
    await openSettings();
    await click('.settings-checkbox-row input');
    await waitFor('unsaved setting', () => document.querySelector('.settings-checkbox-row input')?.checked === true);
    await navigate('dashboard', '.dashboard-page', 'System Dashboard');
    await waitFor('settings dismissed', () => !document.querySelector('.settings-page'));
    await openSettings();
    await waitFor('unsaved setting discarded', () => document.querySelector('.settings-checkbox-row input')?.checked === false);
    assert.equal(calls.filter(call => call.method === 'PUT' && call.pathname === '/api/v1/settings').length, 0);
    await click('.settings-entry-button'); // Repeated entry is idempotent.
    assert.equal(await evaluate(() => document.querySelectorAll('.settings-page').length), 1);
    await navigate('dashboard', '.dashboard-page', 'System Dashboard');
    await evaluate(() => history.back());
    await waitFor('Back returns to settings', () => location.hash === '#settings' && document.querySelector('.settings-save-button')?.disabled === false);
    await evaluate(() => history.forward());
    await waitFor('Forward dismisses settings', () => location.hash === '#dashboard' && !document.querySelector('.settings-page'));
    await openSettings();
    for (const section of ['AI Provider', 'Voice Provider', 'Data & Logs', 'Performance', 'About', 'General']) {
        await click('.settings-sidebar button', section);
        await waitFor(`settings section ${section}`, section => document.querySelector('.settings-header h2')?.textContent === section, section);
        if (section === 'About') {
            await waitFor('local diagnostics privacy explanation', () => document.querySelector('.settings-diagnostics')?.textContent.includes('never uploaded automatically'));
            await click('.settings-diagnostics button', 'Open crash records');
            assert.equal(diagnosticsOpenCalls, 3);
        }
    }
    await click('.settings-checkbox-row input');
    await click('.settings-segmented button', 'Light');
    await delay(600); // Theme preview must not reload the form after React settles.
    assert.deepEqual(await evaluate(() => ({
        theme: document.querySelector('.settings-segmented .is-active')?.textContent,
        login: document.querySelector('.settings-checkbox-row input')?.checked,
    })), { theme: 'Light', login: true }, 'Preview must preserve theme and other unsaved edits');
    await verifyAppearanceSave();
    await waitFor('saved light theme', () => document.documentElement.dataset.theme === 'light');
    assert.equal(settings.theme_mode, 'light');
    assert.equal(settings.launch_at_login, true);
    assert.equal(calls.filter(call => call.method === 'PUT' && call.pathname === '/api/v1/settings').length, 1);
    await navigate('action-plan', '.app-main', 'Synthetic smoke action plan');
    await closeWindow();
    await createWindow();
    await waitFor('completed setup stays complete on reopen', () => document.querySelectorAll('.app-nav a').length === 9
        && !document.querySelector('.onboarding-shell') && document.documentElement.dataset.theme === 'light');
    await waitFor('clean startup diagnostics status fetched', () => !document.querySelector('.crash-diagnostics-notice'));
    await openSettings();
    await waitFor('saved settings survive window reopen', () => document.querySelector('.settings-segmented .is-active')?.textContent === 'Light');
    await verifyAppearanceReload();
    await resetAppearance();
    console.log('PASS text size preview, reduced transparency, save, reopen and restore');
    await checkErrors();
    assert.ok(nativeCalls.themes.includes('light'));
    for (const pathname of Object.keys(readFixtures).filter(name => name !== '/api/v1/usage')) {
        assert.ok(calls.some(call => call.pathname === pathname), `UI did not request ${pathname}`);
    }
    assert.equal(calls.some(call => call.pathname.includes('/camera/stream')), runsRecoveryCase('camera-preview'));
    console.log('PASS settings cancel/reopen, repeated entry, Back/Forward, sections, save/reopen');
    console.log('PASS crash notice, local-only privacy copy, narrow folder action and clean startup');
    await exerciseProviderSettings();
    await evaluate(() => {
        const select = document.querySelector('.settings-section select');
        select.value = 'zh-CN';
        select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click('.settings-save-button');
    await waitFor('Chinese display saved', () => document.querySelector('.settings-header h2')?.textContent === '通用');
    await click('.settings-sidebar button', '关于');
    await waitFor('Chinese local-only privacy copy', () => document.querySelector('.settings-diagnostics')?.textContent.includes('不会自动上传'));
    diagnosticsAvailable = false;
    await closeWindow();
    await createWindow();
    await waitFor('Chinese workspace reopened', () => document.querySelectorAll('.app-nav a').length === 9);
    // Hydrate the settings form before editing; About diagnostics can finish
    // while the canonical settings read is still replacing the draft values.
    await openSettings();
    await click('.settings-sidebar button', '关于');
    await waitFor('diagnostics storage failure is visible and cannot open', () => document.querySelector('.settings-diagnostics')?.textContent.includes('不可用') && document.querySelector('.settings-diagnostics button')?.disabled === true);
    await checkErrors();
    console.log('PASS Chinese privacy copy and unavailable diagnostics without blocking UI');
    await click('.settings-sidebar button', '通用');
    const chineseFontSaves = () => calls.filter(call => call.method === 'PUT' && call.pathname === '/api/v1/settings');
    for (const [id, family] of [['noto-sans-sc', 'Noto Sans SC'], ['microsoft-yahei', 'Microsoft YaHei']]) {
        await waitFor(`settings ready to edit font ${id}`, () =>
            document.querySelector('.settings-save-button')?.disabled === false
            && Boolean(document.querySelector('.settings-chinese-font-select')));
        const savedCount = chineseFontSaves().length;
        const previousStack = await evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font-main'));
        await evaluate(id => {
            const select = document.querySelector('.settings-chinese-font-select');
            select.value = id; select.dispatchEvent(new Event('change', { bubbles: true }));
        }, id);
        assert.equal(await evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font-main')),
            previousStack, `Draft font ${id} must not affect the page before saving`);
        await click('.settings-save-button');
        await waitForFixture(`font ${id} sent in the shared settings save`, () => chineseFontSaves().length > savedCount);
        assert.equal(chineseFontSaves()[savedCount].payload.chinese_font_family, id);
        assert.equal(settings.chinese_font_family, id);
        await waitFor(`saved font ${id} applies to the page`, family => {
            const value = getComputedStyle(document.documentElement).getPropertyValue('--font-main');
            return value.includes(family) && (family !== 'Microsoft YaHei' || !value.includes('Noto Sans SC'));
        }, family);
    }
    await closeWindow(); await createWindow();
    await waitFor('saved Chinese font survives new window', () =>
        document.querySelectorAll('.app-nav a').length === 9
        && getComputedStyle(document.documentElement).getPropertyValue('--font-main').includes('Microsoft YaHei'));
    await window.webContents.debugger.sendCommand('DOM.enable');
    await window.webContents.debugger.sendCommand('CSS.enable');
    for (const lang of ['en', 'zh-CN']) {
        await evaluate(lang => {
            document.documentElement.lang = lang;
            let sample = document.getElementById('font-policy-sample');
            if (!sample) { sample = document.createElement('section'); sample.id = 'font-policy-sample'; document.body.append(sample); }
            sample.innerHTML = '<h2 id="font-policy-heading">长期行动计划</h2><p id="font-policy-body">中文字体固定测试</p>';
        }, lang);
        await window.webContents.capturePage();
        const { root: doc } = await window.webContents.debugger.sendCommand('DOM.getDocument');
        for (const selector of ['#font-policy-heading', '#font-policy-body']) {
            const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: doc.nodeId, selector });
            const { fonts } = await window.webContents.debugger.sendCommand('CSS.getPlatformFontsForNode', { nodeId });
            if (process.platform === 'win32') {
                assert.ok(fonts.length > 0, 'Expected actual rendered CJK glyphs');
                assert.ok(fonts.every(font => /^MicrosoftYaHei/i.test(font.postScriptName)), JSON.stringify(fonts));
            }
        }
    }
    await evaluate(() => { document.getElementById('font-policy-sample').remove(); document.documentElement.lang = 'en'; });
    console.log('PASS font choice persists; actual Windows Chinese heading/body use Microsoft YaHei under English and Chinese document languages');
    if (runsRecoveryCase('sleep-modes')) {
        await navigate('plots', '.app-main', 'Synthetic sleep chart');
        await waitFor('loaded sleep preference', () => document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved');
        assert.equal(await evaluate(() => document.querySelector('.sleep-average-chart')?.dataset.mode), 'segments');
        const manualRefreshes = calls.filter(call => call.method === 'POST' && call.pathname === '/api/v1/plots/refresh').length;
        plotsRevision++;
        readFixtures['/api/v1/plots/data'].charts[0].title = 'Synthetic sleep chart - automatically updated';
        await evaluate(() => window.dispatchEvent(new Event('focus')));
        await waitFor('focus automatically updates source data without manual refresh', () => document.body.innerText.includes('Synthetic sleep chart - automatically updated'));
        assert.equal(calls.filter(call => call.method === 'POST' && call.pathname === '/api/v1/plots/refresh').length, manualRefreshes);
        await evaluate(() => { window.__plotsCanvas = document.querySelector('.sleep-average-chart canvas'); });
        const beforeUnchanged = calls.filter(call => call.pathname === '/api/v1/plots/data').length;
        await evaluate(() => window.dispatchEvent(new Event('focus')));
        await waitForFixture('conditional unchanged request', () => calls.filter(call => call.pathname === '/api/v1/plots/data').length > beforeUnchanged);
        await waitForNetworkIdle();
        assert.equal(await evaluate(() => window.__plotsCanvas === document.querySelector('.sleep-average-chart canvas')), true);
        assert.equal(calls.filter(call => call.pathname === '/api/v1/plots/data').at(-1).query.known_revision, plotsRevision.toString(16).padStart(64, '0'));
        plotsReadFails = true;
        await evaluate(() => window.dispatchEvent(new Event('focus')));
        await waitFor('automatic update failure keeps existing canvas', () => document.body.innerText.includes('503')
            && window.__plotsCanvas === document.querySelector('.sleep-average-chart canvas'));
        await waitForNetworkIdle();
        plotsReadFails = false;
        plotsRevision++;
        readFixtures['/api/v1/plots/data'].charts[0].title = 'Synthetic sleep chart - recovered automatically';
        await evaluate(() => window.dispatchEvent(new Event('focus')));
        await waitFor('automatic update recovers without refresh button', () => document.body.innerText.includes('Synthetic sleep chart - recovered automatically'));
        // Exercise the real production 30-second timer once, rather than
        // replacing timers or invoking the updater directly in this acceptance.
        plotsRevision++;
        readFixtures['/api/v1/plots/data'].charts[0].title = 'Synthetic sleep chart - timer updated';
        const autoDeadline = Date.now() + 36000;
        while (Date.now() < autoDeadline && !await evaluate(() => document.body.innerText.includes('Synthetic sleep chart - timer updated'))) {
            await delay(100);
            await checkErrors();
        }
        assert.equal(await evaluate(() => document.body.innerText.includes('Synthetic sleep chart - timer updated')), true, '30-second timer must update changed data without clicks');
        assert.equal(await evaluate(() => document.querySelector('.sleep-average-chart')?.dataset.mode), 'segments');
        console.log('PASS live source revision, unchanged canvas, transient recovery and real 30-second automatic update');
        await evaluate(() => document.querySelector('.sleep-average-chart canvas').scrollIntoView({ block: 'center' }));
        const sleepPoint = await evaluate(() => {
            const rect = document.querySelector('.sleep-average-chart canvas').getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        });
        await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel', ...sleepPoint, deltaX: 0, deltaY: -160 });
        await delay(350);
        let savedSleepZoom = null;
        for (const mode of ['total', 'monthly', 'rolling', 'segments']) {
            await click(`button[data-sleep-mode="${mode}"]`);
            await waitFor(`saved sleep mode ${mode}`, mode => document.querySelector('.sleep-average-chart')?.dataset.mode === mode
                && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved', mode);
            assert.equal(settings.sleep_chart_mode, mode);
            const saved = calls.filter(call => call.method === 'PUT' && call.pathname === '/api/v1/settings').at(-1);
            assert.deepEqual(saved.payload, { sleep_chart_mode: mode }, 'Mode saves must be partial canonical writes.');
            const zoom = await evaluate(() => Number(document.querySelector('.sleep-average-chart').dataset.zoomStart));
            if (savedSleepZoom === null) {
                assert.ok(zoom > 40, `Native chart wheel must change the original 40% zoom, got ${zoom}`);
                savedSleepZoom = zoom;
            } else assert.ok(Math.abs(zoom - savedSleepZoom) < 0.01, 'Mode changes must retain the native ECharts zoom.');
        }
        sleepPreferenceSaveFails = true;
        await click('button[data-sleep-mode="rolling"]');
        await waitFor('failed sleep preference keeps current graph and an enabled retry', () => {
            const chart = document.querySelector('.sleep-average-chart');
            return chart?.dataset.mode === 'rolling' && chart.dataset.preferenceState === 'unsaved'
                && chart.querySelectorAll('.sleep-average-modes button:not(:disabled)').length === 4
                && chart.querySelector('[data-sleep-preference-action="save"]:not(:disabled)');
        });
        assert.equal(settings.sleep_chart_mode, 'segments');
        sleepPreferenceSaveFails = false;
        await click('[data-sleep-preference-action="save"]');
        await waitFor('recovered sleep preference saved', () => document.querySelector('.sleep-average-chart')?.dataset.mode === 'rolling'
            && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved');
        assert.equal(settings.sleep_chart_mode, 'rolling');

        holdNextSleepPreferenceSave = true;
        await click('button[data-sleep-mode="monthly"]');
        await waitForFixture('held sleep mode write', () => releaseSleepPreferenceSave);
        await waitFor('mean line renders while its save is pending', () => document.querySelector('.sleep-average-chart')?.dataset.mode === 'monthly'
            && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saving'
            && document.querySelectorAll('.sleep-average-modes button:not(:disabled)').length === 4);
        assert.equal(settings.sleep_chart_mode, 'rolling');
        await click('button[data-sleep-mode="total"]');
        await waitFor('newer choice renders before older save settles', () => document.querySelector('.sleep-average-chart')?.dataset.mode === 'total');
        releaseSleepPreferenceSave();
        releaseSleepPreferenceSave = null;
        await waitFor('latest sleep preference wins after the older write resumes', () => document.querySelector('.sleep-average-chart')?.dataset.mode === 'total'
            && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved');
        assert.equal(settings.sleep_chart_mode, 'total');
        await closeWindow(); await createWindow();
        await waitFor('workspace restored after sleep preference save', () => document.querySelectorAll('.app-nav a').length === 9);
        await navigate('plots', '.app-main', 'Synthetic sleep chart');
        await waitFor('sleep preference survives new window', () => document.querySelector('.sleep-average-chart')?.dataset.mode === 'total'
            && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved');
        await window.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 320, height: 900, deviceScaleFactor: 1, mobile: false });
        await delay(350);
        await waitFor('sleep controls fit narrow window', () => {
            const controls = document.querySelector('.sleep-average-modes');
            return controls && controls.getBoundingClientRect().width < 320 && controls.scrollWidth <= controls.clientWidth + 1;
        });
        await window.webContents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
        await closeWindow(); await createWindow();
        await waitFor('workspace ready before injecting settings failure', () => document.querySelectorAll('.app-nav a').length === 9);
        sleepPreferenceReadFails = true;
        await navigate('plots', '.app-main', 'Synthetic sleep chart');
        await waitFor('sleep preference read failure does not disable the four modes', () => {
            const chart = document.querySelector('.sleep-average-chart');
            return chart?.dataset.preferenceState === 'unsaved'
                && chart.querySelector('[data-sleep-preference-action="load"]:not(:disabled)')
                && chart.querySelectorAll('.sleep-average-modes button:not(:disabled)').length === 4;
        });
        holdNextSleepPreferenceRead = true;
        sleepPreferenceReadFails = false;
        await click('[data-sleep-preference-action="load"]');
        await waitForFixture('held preference read to exercise the real deadline', () => releaseSleepPreferenceRead);
        const preferenceDeadlineStarted = Date.now();
        await waitFor('sleep preference read reaches its deadline without disabling the chart', () => {
            const chart = document.querySelector('.sleep-average-chart');
            return chart?.dataset.preferenceState === 'unsaved'
                && chart.querySelector('[data-sleep-preference-action="load"]:not(:disabled)')
                && chart.querySelectorAll('.sleep-average-modes button:not(:disabled)').length === 4;
        });
        assert.ok(Date.now() - preferenceDeadlineStarted >= 3500, 'An unanswered read should settle at the real timeout, not fail immediately.');
        releaseSleepPreferenceRead();
        releaseSleepPreferenceRead = null;
        holdNextSleepPreferenceRead = true;
        await click('[data-sleep-preference-action="load"]');
        await waitForFixture('held preference read retry', () => releaseSleepPreferenceRead);
        await waitFor('sleep modes stay usable while preference read is pending', () => document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'loading'
            && document.querySelectorAll('.sleep-average-modes button:not(:disabled)').length === 4);
        await click('button[data-sleep-mode="rolling"]');
        await waitFor('sleep mode saves without waiting for the earlier read', () => document.querySelector('.sleep-average-chart')?.dataset.mode === 'rolling'
            && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved');
        assert.equal(settings.sleep_chart_mode, 'rolling');
        releaseSleepPreferenceRead();
        releaseSleepPreferenceRead = null;
        await delay(200);
        assert.equal(await evaluate(() => document.querySelector('.sleep-average-chart')?.dataset.mode), 'rolling',
            'An older preference read must never roll back a newer mode.');
        console.log('PASS responsive sleep overlays, canonical persistence, reopen, read deadline, delayed/failed writes, and stale response protection');
        readFixtures['/api/v1/plots/data'].charts[0] = syntheticSleepChart(2557, 2020);
        await click('.app-main button', '刷新图表');
        await waitFor('source refresh recomputes grouping from the restored percentage window', () => document.querySelector('.sleep-average-chart')?.dataset.granularity === 'year'
            && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved');
        await click('button[data-sleep-mode="segments"]');
        await waitFor('annual adaptive average', () => document.querySelector('.sleep-average-chart')?.dataset.granularity === 'year'
            && document.querySelector('.sleep-average-granularity')?.textContent.includes('按年统计')
            && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved');
        const beforeAdaptiveZoom = calls.filter(call => call.method === 'PUT' && call.pathname === '/api/v1/settings').length;
        const zoomUntil = async (expected, deltaY) => {
            // ECharts may scale each wheel tick by only 1.1. Expanding a weekly
            // window beyond three years requires more ticks than a month view.
            for (let attempt = 0; attempt < 40; attempt++) {
                if (await evaluate(expected => document.querySelector('.sleep-average-chart')?.dataset.granularity === expected, expected)) return;
                await evaluate(() => document.querySelector('.sleep-average-chart canvas').scrollIntoView({ block: 'center' }));
                const point = await evaluate(() => {
                    const rect = document.querySelector('.sleep-average-chart canvas').getBoundingClientRect();
                    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
                });
                await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY });
                await delay(220);
            }
            const actual = await evaluate(() => {
                const chart = document.querySelector('.sleep-average-chart');
                return { unit: chart?.dataset.granularity, start: chart?.dataset.zoomStart, end: chart?.dataset.zoomEnd };
            });
            throw new Error(`Native zoom did not reach ${expected} grouping: ${JSON.stringify(actual)}`);
        };
        await zoomUntil('quarter', -160);
        await waitFor('quarter label matches actual grouping', () => document.querySelector('.sleep-average-granularity')?.textContent.includes('按季度统计'));
        await zoomUntil('month', -160);
        await waitFor('month label matches actual grouping', () => document.querySelector('.sleep-average-granularity')?.textContent.includes('按月统计'));
        await zoomUntil('week', -160);
        await waitFor('week label matches actual grouping', () => document.querySelector('.sleep-average-granularity')?.textContent.includes('按周统计'));
        const weeklyZoom = await evaluate(() => Number(document.querySelector('.sleep-average-chart').dataset.zoomStart));
        await click('button[data-sleep-mode="monthly"]');
        await waitFor('mean-line mode keeps weekly grouping', () => document.querySelector('.sleep-average-chart')?.dataset.mode === 'monthly'
            && document.querySelector('.sleep-average-chart')?.dataset.granularity === 'week'
            && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved');
        assert.ok(Math.abs(await evaluate(() => Number(document.querySelector('.sleep-average-chart').dataset.zoomStart)) - weeklyZoom) < 0.01);
        await click('button[data-sleep-mode="segments"]');
        await waitFor('weekly segments restored', () => document.querySelector('.sleep-average-chart')?.dataset.mode === 'segments'
            && document.querySelector('.sleep-average-chart')?.dataset.granularity === 'week'
            && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved');
        await zoomUntil('year', 160);
        await waitFor('zooming out restores annual groups', () => document.querySelector('.sleep-average-granularity')?.textContent.includes('按年统计'));
        assert.equal(calls.filter(call => call.method === 'PUT' && call.pathname === '/api/v1/settings').length, beforeAdaptiveZoom + 2,
            'Only the two explicit weekly mode changes may write settings; derived grouping must not.');
        const adaptiveZoom = await evaluate(() => Number(document.querySelector('.sleep-average-chart').dataset.zoomStart));
        await click('button[data-sleep-mode="monthly"]');
        await waitFor('mean-line mode keeps annual grouping', () => document.querySelector('.sleep-average-chart')?.dataset.mode === 'monthly'
            && document.querySelector('.sleep-average-chart')?.dataset.granularity === 'year'
            && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved');
        assert.ok(Math.abs(await evaluate(() => Number(document.querySelector('.sleep-average-chart').dataset.zoomStart)) - adaptiveZoom) < 0.01);
        await click('button[data-sleep-mode="rolling"]');
        await waitFor('fixed rolling mode does not show adaptive period label', () => document.querySelector('.sleep-average-chart')?.dataset.mode === 'rolling'
            && !document.querySelector('.sleep-average-granularity')
            && document.querySelector('.sleep-average-chart')?.dataset.preferenceState === 'saved');
        await checkErrors();
        console.log('PASS native zoom adapts year/quarter/month/week groups, preserves weekly view across modes and never persists derived grouping');
    }
    console.log('RESULT', JSON.stringify({ productionOrigin: security.origin, primaryPages: 9, rendererErrors: errors.length, expectedLifecycleCancellations: expectedCancellations.length, requests: calls.length, isolated: true }));
}

async function finish(code) {
    if (shuttingDown) return;
    shuttingDown = true;
    if (window && !window.isDestroyed()) {
        if (window.webContents.debugger.isAttached()) window.webContents.debugger.detach();
        window.destroy();
    }
    window = null;
    releaseSleepPreferenceRead?.();
    releaseSleepPreferenceSave?.();
    if (server) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
    // Release storage files before removing the isolated temporary profile.
    await smokeSession?.clearStorageData();
    try {
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
        // Windows may retain Chromium profile locks until process exit. It is
        // still a disposable OS-temp profile, never the real user's profile.
        console.warn('Temporary smoke profile cleanup deferred until OS temp cleanup.');
    }
    app.exit(code);
}

const timeout = setTimeout(() => {
    console.error('Unified UI smoke exceeded 130 seconds');
    void finish(1);
}, 130000);
timeout.unref();

app.whenReady().then(async () => {
    console.log('STAGE Electron ready');
    server = createServer((req, res) => {
        void serveFixture(req, res).catch(error => {
            errors.push(`Synthetic backend: ${error.message}`);
            res.writeHead(500).end('{}');
        });
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    backendConnection = resolveBackendConnection({ baseUrl: `http://127.0.0.1:${server.address().port}` });
    const requestBackendJson = createBackendJsonRequester({ connection: backendConnection });
    ipcMain.on('platform:get-descriptor', event => {
        event.returnValue = window && !window.isDestroyed() && event.sender === window.webContents ? {
            kind: 'electron', os: process.platform, systemLocale: 'en-US',
            capabilities: { customTitleBar: true, pickLegacyRoot: true, launchAtLogin: true, cameraAccess: false, openSettingsPath: false, notifications: false },
            backend: { ...backendConnection, rendererOrigin: 'vantage://app' },
            app: { version: '0.0.0-smoke', mode: 'electron' },
        } : null;
    });
    const handle = (channel, callback) => ipcMain.handle(channel, (event, ...args) => {
        if (shuttingDown) return null;
        assert.ok(window && !window.isDestroyed() && event.sender === window.webContents, 'Only the current app window may use the preload bridge.');
        return callback(...args);
    });
    handle('backend:wait-until-ready', () => ({ ready: true }));
    handle('backend:configuration-request', requestBackendJson);
    handle('platform:get-system-locale', () => 'en-US');
    handle('platform:apply-saved-preferences', () => { nativeCalls.preferences++; return { applied: true }; });
    handle('platform:set-title-bar-theme', theme => { nativeCalls.themes.push(theme); return { applied: true }; });
    handle('platform:pick-legacy-root', () => { nativeCalls.picker++; return { path: null }; });
    handle('diagnostics:get-status', () => ({ localOnly: true, available: diagnosticsAvailable, nativeCollector: diagnosticsAvailable, directory: 'synthetic-diagnostics', previousInterrupted }));
    handle('diagnostics:open-directory', () => { diagnosticsOpenCalls++; return { opened: !diagnosticsOpenFails }; });
    handle('never-stop:invoke', method => method === 'state'
        ? { ok: true, value: { appVersion: '0.0.0-smoke', projects: [], resources: [], settings: {}, principles: '' } }
        : { ok: false, error: 'Unsupported synthetic Never Stop operation' });
    smokeSession = session.fromPartition('vantage-unified-ui-smoke');
    smokeSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    smokeSession.setPermissionCheckHandler(() => false);
    installAppProtocol({ session: smokeSession, getWebContents: () => window?.webContents, assetRoot, connection: backendConnection });
    // Preserve installAppProtocol's onBeforeRequest identity gate. This separate
    // stage denies direct network access; protocol proxying uses Node loopback.
    smokeSession.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, callback) => {
        forbiddenNetwork.push(details.url);
        callback({ cancel: true });
    });
    if (recoveryCase === 'appearance') await previewAppearance();
    else if (recoveryCase === 'expanded') await previewExpanded();
    else await exerciseUi();
    await finish(0);
}).catch(async error => {
    console.error(error);
    console.error('DIAGNOSTICS', JSON.stringify({ errors, unexpectedRequests, forbiddenNetwork }));
    await finish(1);
});
