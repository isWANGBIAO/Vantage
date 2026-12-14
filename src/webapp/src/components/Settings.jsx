import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  Info,
  Gauge,
  Mic,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Star,
  Trash2,
} from 'lucide-react';
import { fetchBackendJson } from '../utils/backendRequest';
import {
  normalizeModelList,
  normalizeProviderModels,
  resolveRefreshedModelSelection,
  resolveInheritedAiProvider,
} from '../utils/providerModels';
import { loadSettingsState, openSettingsPath, saveSettingsState } from '../utils/settingsState';
import { useDisplayLanguage } from '../context/DisplayLanguageContext.jsx';
import ConfirmButton from './ConfirmButton.jsx';
import { getPlatformAdapter } from '../utils/platformAdapter';
import { getFontFamilies } from '../utils/fontFamily.js';
import automationLimits from '../utils/automationLimits.cjs';
import './AppearanceControls.css';

const { MIN_FONT_SIZE_PERCENT, MAX_FONT_SIZE_PERCENT, DEFAULT_FONT_SIZE_PERCENT } = automationLimits;

const SECTION_ORDER = [
  { key: 'general', labelKey: 'settings.section.general', icon: SlidersHorizontal },
  { key: 'ai_provider', labelKey: 'settings.section.ai_provider', icon: Bot },
  { key: 'voice_provider', labelKey: 'settings.section.voice_provider', icon: Mic },
  { key: 'data_logs', labelKey: 'settings.section.data_logs', icon: FolderOpen },
  { key: 'performance', labelKey: 'settings.section.performance', icon: Gauge },
  { key: 'about', labelKey: 'settings.section.about', icon: Info },
];

const LANGUAGE_OPTIONS = [
  { value: 'system', labelKey: 'app.language.follow_system' },
  { value: 'zh-CN', labelKey: 'app.language.zh_cn' },
  { value: 'en-US', labelKey: 'app.language.en_us' },
];

const THEME_OPTIONS = [
  { value: 'auto', labelKey: 'settings.general.theme_auto' },
  { value: 'dark', labelKey: 'settings.general.theme_dark' },
  { value: 'light', labelKey: 'settings.general.theme_light' },
];

const CHINESE_FONT_OPTIONS = [
  { value: 'microsoft-yahei', label: '微软雅黑' },
  { value: 'noto-sans-sc', label: 'Noto Sans SC' },
  { value: 'microsoft-jhenghei', label: '微軟正黑體' },
  { value: 'pingfang-sc', label: 'PingFang SC' },
];

const DEFAULT_VOICE_MODEL = 'FunAudioLLM/SenseVoiceSmall';
const PROVIDER_MODE_OPTIONS = [
  { value: 'inherit_ai', labelKey: 'settings.provider.mode.inherit_ai' },
  { value: 'custom', labelKey: 'settings.provider.mode.custom' },
];

const PATH_LABELS = [
  ['config', 'settings.paths.config'],
  ['history', 'settings.paths.history'],
  ['logs', 'settings.paths.logs'],
  ['plots', 'settings.paths.plots'],
  ['cache', 'settings.paths.cache'],
  ['runtime', 'settings.paths.runtime'],
  ['data', 'settings.paths.data'],
];

function createProviderEntry(route, entry = {}) {
  const normalizedRoute = typeof route === 'string' && route.trim() ? route.trim() : 'custom';
  const model = typeof entry.model === 'string' ? entry.model.trim() : '';
  return {
    ...entry,
    route: normalizedRoute,
    name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : normalizedRoute,
    type: entry.type === 'openai-compatible' ? entry.type : 'openai-compatible',
    enabled: typeof entry.enabled === 'boolean' ? entry.enabled : true,
    api_key: typeof entry.api_key === 'string' ? entry.api_key : '',
    base_url: typeof entry.base_url === 'string' ? entry.base_url : '',
    model,
    models: normalizeProviderModels({ ...entry, model }),
    last_refreshed_at: typeof entry.last_refreshed_at === 'string' ? entry.last_refreshed_at : null,
    has_api_key: Boolean(entry.has_api_key),
  };
}

function ModelSelectControl({
  value,
  models = [],
  placeholder,
  label,
  onChange,
}) {
  const hasDiscoveredModels = models.length > 0;
  const options = normalizeModelList(models, value);

  if (hasDiscoveredModels && options.length > 0) {
    return (
      <select
        aria-label={label}
        className="settings-input settings-provider-model-select"
        value={value || options[0]}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((model) => (
          <option key={model} value={model}>
            {model}
          </option>
        ))}
      </select>
    );
  }

  return (
    <input
      aria-label={label}
      className="settings-input settings-provider-model-select"
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function normalizeProviderConfigForForm(providerConfig) {
  const providers = {};
  const rawProviders = providerConfig?.providers && typeof providerConfig.providers === 'object'
    ? providerConfig.providers
    : {};

  for (const [route, entry] of Object.entries(rawProviders)) {
    const normalizedRoute = typeof route === 'string' && route.trim() ? route.trim() : '';
    if (!normalizedRoute) {
      continue;
    }
    providers[normalizedRoute] = createProviderEntry(normalizedRoute, entry);
  }

  const providerRoutes = Object.keys(providers);
  const selectedProvider = (
    providerConfig?.selected_provider && providers[providerConfig.selected_provider]
      ? providerConfig.selected_provider
      : providerRoutes[0]
  ) || 'custom';

  if (providerRoutes.length === 0) {
    providers.custom = createProviderEntry('custom');
  }

  return {
    ...providerConfig,
    version: 2,
    selected_provider: selectedProvider,
    providers,
  };
}

function buildProviderRoute(baseRoute, providers) {
  const normalizedBase = baseRoute || 'custom';
  if (!providers[normalizedBase]) {
    return normalizedBase;
  }

  let index = 2;
  while (providers[`${normalizedBase}_${index}`]) {
    index += 1;
  }
  return `${normalizedBase}_${index}`;
}

function SettingsRow({ label, children }) {
  return (
    <div className="settings-row">
      <span className="settings-row-label">{label}</span>
      <span className="settings-row-control">{children}</span>
    </div>
  );
}

export default function Settings({ currentTheme = 'dark', currentThemeMode = 'dark', onSettingsApplied }) {
  const { displayLanguage, systemLocale, setDisplayLanguage, t } = useDisplayLanguage();
  const [activeSection, setActiveSection] = useState('general');
  const [activeProviderRoute, setActiveProviderRoute] = useState('custom');
  const [providerRouteDraft, setProviderRouteDraft] = useState('custom');
  const [state, setState] = useState(null);
  const [form, setForm] = useState({
    displayLanguage,
    theme: currentTheme,
    themeMode: currentThemeMode,
    chineseFontFamily: 'microsoft-yahei',
    fontSizePercent: DEFAULT_FONT_SIZE_PERCENT,
    reduceTransparency: false,
    launchAtLogin: false,
    actionPlanAutoGenerate: true,
    voiceProviderMode: 'inherit_ai',
    voiceBaseUrl: '',
    voiceApiKey: '',
    voiceModel: DEFAULT_VOICE_MODEL,
    voiceModels: [DEFAULT_VOICE_MODEL],
    voiceLastRefreshedAt: null,
    voiceHasApiKey: false,
    imageProviderMode: 'inherit_ai',
    imageBaseUrl: '',
    imageApiKey: '',
    imageModel: '',
    imageModels: [],
    imageLastRefreshedAt: null,
    imageHasApiKey: false,
    providerConfig: normalizeProviderConfigForForm(null),
  });
  const [showApiKey, setShowApiKey] = useState(false);
  const [showVoiceApiKey, setShowVoiceApiKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [refreshingSpecialModels, setRefreshingSpecialModels] = useState(null);
  const [saveStatus, setSaveStatus] = useState('');
  const [diagnosticsStatus, setDiagnosticsStatus] = useState(null);
  const initialFormDefaults = useRef({ displayLanguage, theme: currentTheme, themeMode: currentThemeMode });
  const translateRef = useRef(t);
  useEffect(() => { translateRef.current = t; }, [t]);

  useEffect(() => {
    let cancelled = false;
    getPlatformAdapter().diagnostics.getStatus().then((status) => {
      if (!cancelled) setDiagnosticsStatus(status);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const openCrashRecords = async () => {
    try {
      const result = await getPlatformAdapter().diagnostics.openDirectory();
      setSaveStatus(result?.opened ? '' : t('diagnostics.open_failed'));
    } catch {
      setSaveStatus(t('diagnostics.open_failed'));
    }
  };

  useEffect(() => {
    let cancelled = false;

    async function loadState() {
      try {
        const [nextState, modelCatalog] = await Promise.all([
          loadSettingsState(),
          fetchBackendJson('/api/v1/models', { retryPolicy: 'load' }).catch(() => null),
        ]);
        if (cancelled) {
          return;
        }

        const providerConfig = normalizeProviderConfigForForm(nextState.provider);
        const selectedProvider = providerConfig.providers[providerConfig.selected_provider];
        if (!selectedProvider.model && typeof modelCatalog?.default_model === 'string') {
          providerConfig.providers[providerConfig.selected_provider] = {
            ...selectedProvider,
            model: modelCatalog.default_model,
            models: normalizeProviderModels({ ...selectedProvider, model: modelCatalog.default_model }),
          };
        }
        setState(nextState);
        setActiveProviderRoute(providerConfig.selected_provider);
        setProviderRouteDraft(providerConfig.selected_provider);
        setForm({
          displayLanguage: nextState.settings.displayLanguage || initialFormDefaults.current.displayLanguage,
          theme: nextState.settings.theme || initialFormDefaults.current.theme,
          themeMode: nextState.settings.themeMode || nextState.settings.theme || initialFormDefaults.current.themeMode,
          chineseFontFamily: nextState.settings.chineseFontFamily || 'microsoft-yahei',
          fontSizePercent: nextState.settings.fontSizePercent ?? DEFAULT_FONT_SIZE_PERCENT,
          reduceTransparency: nextState.settings.reduceTransparency === true,
          launchAtLogin: Boolean(nextState.settings.launchAtLogin),
          actionPlanAutoGenerate: nextState.settings.actionPlanAutoGenerate !== false,
          voiceProviderMode: nextState.settings.voiceProviderMode || 'inherit_ai',
          voiceBaseUrl: nextState.settings.voiceBaseUrl || '',
          voiceApiKey: nextState.settings.voiceApiKey || '',
          voiceModel: nextState.settings.voiceModel || DEFAULT_VOICE_MODEL,
          voiceModels: normalizeModelList(nextState.settings.voiceModels, nextState.settings.voiceModel || DEFAULT_VOICE_MODEL),
          voiceLastRefreshedAt: nextState.settings.voiceLastRefreshedAt || null,
          voiceHasApiKey: Boolean(nextState.settings.voiceHasApiKey),
          imageProviderMode: nextState.settings.imageProviderMode || 'inherit_ai',
          imageBaseUrl: nextState.settings.imageBaseUrl || '',
          imageApiKey: nextState.settings.imageApiKey || '',
          imageModel: nextState.settings.imageModel || '',
          imageModels: normalizeModelList(nextState.settings.imageModels, nextState.settings.imageModel || ''),
          imageLastRefreshedAt: nextState.settings.imageLastRefreshedAt || null,
          imageHasApiKey: Boolean(nextState.settings.imageHasApiKey),
          providerConfig,
        });
      } catch (error) {
        if (!cancelled) {
          setSaveStatus(translateRef.current('settings.load.failed', { error: error.message || String(error) }));
        }
      }
    }

    void loadState();

    return () => {
      cancelled = true;
    };
  }, []);

  const providerRoutes = Object.keys(form.providerConfig.providers);
  const currentProviderRoute = form.providerConfig.providers[activeProviderRoute]
    ? activeProviderRoute
    : form.providerConfig.selected_provider;
  const currentProvider = form.providerConfig.providers[currentProviderRoute] || createProviderEntry(currentProviderRoute);
  // inherit_ai is resolved by the backend from saved configuration, not from
  // whichever provider happens to be open in this unsaved editor.
  const inheritedAiProvider = resolveInheritedAiProvider(state);

  const diagnosticsText = useMemo(() => {
    if (!state) {
      return '';
    }

    return [
      `Vantage ${state.app.version}`,
      `buildDate=${state.app.buildDate || ''}`,
      `buildCommit=${state.app.buildCommit || ''}`,
      `mode=${state.app.mode}`,
      `backendRuntime=${state.app.backendRuntimePath || ''}`,
      `dataDir=${state.app.dataDir || ''}`,
      `language=${form.displayLanguage}`,
      `theme=${form.theme}`,
      `themeMode=${form.themeMode}`,
      `chineseFontFamily=${form.chineseFontFamily}`,
      `fontSizePercent=${form.fontSizePercent}`,
      `reduceTransparency=${form.reduceTransparency}`,
      `actionPlanAutoGenerate=${form.actionPlanAutoGenerate}`,
      `voiceProviderMode=${form.voiceProviderMode}`,
      `voiceBaseUrl=${form.voiceBaseUrl || ''}`,
      `voiceModel=${form.voiceModel || ''}`,
      `imageProviderMode=${form.imageProviderMode}`,
      `imageBaseUrl=${form.imageBaseUrl || ''}`,
      `imageModel=${form.imageModel || ''}`,
      `provider=${form.providerConfig.selected_provider || ''}`,
    ].join('\n');
  }, [
    form.actionPlanAutoGenerate,
    form.displayLanguage,
    form.providerConfig.selected_provider,
    form.theme,
    form.themeMode,
    form.chineseFontFamily,
    form.fontSizePercent,
    form.reduceTransparency,
    form.voiceProviderMode,
    form.voiceBaseUrl,
    form.voiceModel,
    form.imageProviderMode,
    form.imageBaseUrl,
    form.imageModel,
    state,
  ]);

  const updateProviderConfig = (updater) => {
    setForm((prev) => ({
      ...prev,
      providerConfig: updater(prev.providerConfig),
    }));
  };

  const updateProvider = (key, value) => {
    updateProviderConfig((providerConfig) => {
      const route = currentProviderRoute;
      const provider = createProviderEntry(route, providerConfig.providers[route]);
      const nextProvider = {
        ...provider,
        [key]: value,
      };
      if (key === 'model') {
        nextProvider.models = normalizeProviderModels(nextProvider);
      }
      if (key === 'base_url' || key === 'api_key') {
        nextProvider.model_capabilities = {};
        nextProvider.model_token_limits = {};
      }
      return {
        ...providerConfig,
        providers: {
          ...providerConfig.providers,
          [route]: createProviderEntry(route, nextProvider),
        },
      };
    });
  };

  const commitProviderRoute = () => {
    const normalizedRoute = providerRouteDraft.trim();
    if (!normalizedRoute || normalizedRoute === currentProviderRoute) {
      setProviderRouteDraft(currentProviderRoute);
      return;
    }

    const providers = { ...form.providerConfig.providers };
    const current = createProviderEntry(currentProviderRoute, providers[currentProviderRoute]);
    if (current.api_key === '********') {
      setProviderRouteDraft(currentProviderRoute);
      setSaveStatus(t('settings.provider.rename_requires_key'));
      return;
    }
    delete providers[currentProviderRoute];
    const safeRoute = buildProviderRoute(normalizedRoute, providers);
    providers[safeRoute] = createProviderEntry(safeRoute, {
      ...current,
      route: safeRoute,
      name: current.name === currentProviderRoute ? safeRoute : current.name,
    });
    const nextProviderConfig = {
      ...form.providerConfig,
      selected_provider: form.providerConfig.selected_provider === currentProviderRoute
        ? safeRoute
        : form.providerConfig.selected_provider,
      providers,
    };
    setForm((prev) => ({
      ...prev,
      providerConfig: nextProviderConfig,
    }));
    setActiveProviderRoute(safeRoute);
    setProviderRouteDraft(safeRoute);
  };

  const addProvider = () => {
    const route = buildProviderRoute('custom', form.providerConfig.providers);
    const nextProviderConfig = {
      ...form.providerConfig,
      selected_provider: form.providerConfig.selected_provider || route,
      providers: {
        ...form.providerConfig.providers,
        [route]: createProviderEntry(route),
      },
    };
    setForm((prev) => ({
      ...prev,
      providerConfig: nextProviderConfig,
    }));
    setActiveProviderRoute(route);
    setProviderRouteDraft(route);
  };

  const confirmProviderDelete = (route) => {

    const providers = { ...form.providerConfig.providers };
    delete providers[route];
    const routes = Object.keys(providers);
    if (routes.length === 0) {
      providers.custom = createProviderEntry('custom');
      routes.push('custom');
    }
    const nextSelected = form.providerConfig.selected_provider === route
      ? routes[0]
      : form.providerConfig.selected_provider;
    const nextActive = route === currentProviderRoute ? nextSelected : currentProviderRoute;
    const nextProviderConfig = {
      ...form.providerConfig,
      selected_provider: nextSelected,
      providers,
    };
    setForm((prev) => ({
      ...prev,
      providerConfig: nextProviderConfig,
    }));
    setActiveProviderRoute(nextActive);
    setProviderRouteDraft(nextActive);
  };

  const setDefaultProvider = (route) => {
    updateProviderConfig((providerConfig) => ({
      ...providerConfig,
      selected_provider: route,
    }));
  };

  const toggleProviderEnabled = (route) => {
    updateProviderConfig((providerConfig) => ({
      ...providerConfig,
      providers: {
        ...providerConfig.providers,
        [route]: createProviderEntry(route, {
          ...providerConfig.providers[route],
          enabled: providerConfig.providers[route]?.enabled === false,
        }),
      },
    }));
  };

  const refreshProviderModels = async () => {
    setRefreshingModels(true);
    setSaveStatus('');
    try {
      const payload = await fetchBackendJson('/api/v1/models/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          route: currentProviderRoute,
          base_url: currentProvider.base_url,
          api_key: currentProvider.api_key,
          type: currentProvider.type,
        }),
        retryPolicy: 'mutation',
      });
      const discoveredModels = Array.isArray(payload?.models) ? payload.models : [];
      updateProviderConfig((providerConfig) => {
        // A response belongs to the exact draft entry that initiated it. A
        // deleted, renamed, edited, or replaced provider must never be rebuilt.
        if (providerConfig.providers[currentProviderRoute] !== currentProvider) return providerConfig;
        const provider = createProviderEntry(currentProviderRoute, providerConfig.providers[currentProviderRoute]);
        const nextSelection = resolveRefreshedModelSelection({
          currentModel: provider.model,
          currentModels: provider.models,
          discoveredModels,
        });
        return {
          ...providerConfig,
          providers: {
            ...providerConfig.providers,
            [currentProviderRoute]: createProviderEntry(currentProviderRoute, {
              ...provider,
              model: nextSelection.model,
              models: nextSelection.models,
              model_capabilities: payload?.model_capabilities || {},
              model_token_limits: payload?.model_token_limits || {},
              last_refreshed_at: new Date().toISOString(),
            }),
          },
        };
      });
      setSaveStatus(t('settings.provider.refresh_success', { count: discoveredModels.length }));
    } catch (error) {
      setSaveStatus(t('settings.provider.refresh_failed', { error: error.message || String(error) }));
    } finally {
      setRefreshingModels(false);
    }
  };

  const refreshSpecialProviderModels = async (kind) => {
    const isVoice = kind === 'voice';
    const mode = isVoice ? form.voiceProviderMode : form.imageProviderMode;
    setRefreshingSpecialModels(kind);
    setSaveStatus('');
    try {
      const payload = await fetchBackendJson('/api/v1/providers/models/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          mode,
          route: mode === 'inherit_ai' ? (inheritedAiProvider?.route || '') : kind,
          base_url: isVoice ? form.voiceBaseUrl : form.imageBaseUrl,
          api_key: isVoice ? form.voiceApiKey : form.imageApiKey,
          type: mode === 'inherit_ai' ? inheritedAiProvider?.type : currentProvider.type,
        }),
        retryPolicy: 'mutation',
      });
      const discoveredModels = Array.isArray(payload?.models) ? payload.models : [];
      const refreshedAt = new Date().toISOString();
      setForm((prev) => {
        if (isVoice) {
          const nextSelection = resolveRefreshedModelSelection({
            currentModel: prev.voiceModel,
            currentModels: prev.voiceModels,
            discoveredModels,
            fallbackModel: DEFAULT_VOICE_MODEL,
          });
          return {
            ...prev,
            voiceModel: nextSelection.model,
            voiceModels: nextSelection.models,
            voiceLastRefreshedAt: refreshedAt,
          };
        }
        const nextSelection = resolveRefreshedModelSelection({
          currentModel: prev.imageModel,
          currentModels: prev.imageModels,
          discoveredModels,
        });
        return {
          ...prev,
          imageModel: nextSelection.model,
          imageModels: nextSelection.models,
          imageLastRefreshedAt: refreshedAt,
        };
      });
      setSaveStatus(t('settings.provider.refresh_success', { count: discoveredModels.length }));
    } catch (error) {
      setSaveStatus(t('settings.provider.refresh_failed', { error: error.message || String(error) }));
    } finally {
      setRefreshingSpecialModels(null);
    }
  };

  const updateThemeMode = (themeMode) => {
    const nextTheme = themeMode === 'auto' ? currentTheme : themeMode;
    setForm((prev) => ({ ...prev, themeMode, theme: nextTheme }));
    onSettingsApplied?.({ themeMode, theme: nextTheme });
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveStatus('');
    try {
      const savedState = await saveSettingsState(form);
      const providerConfig = normalizeProviderConfigForForm(savedState.provider);
      setState(savedState);
      setActiveProviderRoute(providerConfig.selected_provider);
      setProviderRouteDraft(providerConfig.selected_provider);
      setForm((prev) => ({
        ...prev,
        displayLanguage: savedState.settings.displayLanguage,
        theme: savedState.settings.theme,
        themeMode: savedState.settings.themeMode,
        chineseFontFamily: savedState.settings.chineseFontFamily || 'microsoft-yahei',
        fontSizePercent: savedState.settings.fontSizePercent ?? DEFAULT_FONT_SIZE_PERCENT,
        reduceTransparency: savedState.settings.reduceTransparency === true,
        launchAtLogin: Boolean(savedState.settings.launchAtLogin),
        actionPlanAutoGenerate: savedState.settings.actionPlanAutoGenerate !== false,
        voiceProviderMode: savedState.settings.voiceProviderMode || 'inherit_ai',
        voiceBaseUrl: savedState.settings.voiceBaseUrl || '',
        voiceApiKey: savedState.settings.voiceApiKey || '',
        voiceModel: savedState.settings.voiceModel || DEFAULT_VOICE_MODEL,
        voiceModels: normalizeModelList(savedState.settings.voiceModels, savedState.settings.voiceModel || DEFAULT_VOICE_MODEL),
        voiceLastRefreshedAt: savedState.settings.voiceLastRefreshedAt || null,
        voiceHasApiKey: Boolean(savedState.settings.voiceHasApiKey),
        imageProviderMode: savedState.settings.imageProviderMode || 'inherit_ai',
        imageBaseUrl: savedState.settings.imageBaseUrl || '',
        imageApiKey: savedState.settings.imageApiKey || '',
        imageModel: savedState.settings.imageModel || '',
        imageModels: normalizeModelList(savedState.settings.imageModels, savedState.settings.imageModel || ''),
        imageLastRefreshedAt: savedState.settings.imageLastRefreshedAt || null,
        imageHasApiKey: Boolean(savedState.settings.imageHasApiKey),
        providerConfig,
      }));
      await setDisplayLanguage(savedState.settings.displayLanguage);
      onSettingsApplied?.(savedState.settings);
      window.dispatchEvent(new CustomEvent('vantage:settings-updated', {
        detail: savedState.settings,
      }));
      const modelCatalog = await fetchBackendJson('/api/v1/models', { retryPolicy: 'poll' }).catch(() => null);
      window.dispatchEvent(new CustomEvent('vantage:llm-models-updated', {
        detail: modelCatalog || {
          models: [],
          default_model: providerConfig.providers[providerConfig.selected_provider]?.model || null,
          default_provider_route: providerConfig.selected_provider,
          providers: [],
          model_options: [],
        },
      }));
      setSaveStatus(t('settings.save.saved'));
    } catch (error) {
      setSaveStatus(t('settings.save.failed', { error: error.message || String(error) }));
    } finally {
      setSaving(false);
    }
  };

  const openPath = async (pathKey) => {
    const opened = await openSettingsPath(pathKey);
    if (!opened) {
      setSaveStatus(t('settings.paths.open_failed'));
    }
  };

  const copyDiagnostics = async () => {
    if (!diagnosticsText) {
      return;
    }
    try {
      if (!navigator.clipboard?.writeText) {
        copyDiagnosticsFallback(diagnosticsText);
        setSaveStatus(t('settings.about.copy_failed'));
        return;
      }
      await navigator.clipboard.writeText(diagnosticsText);
      setSaveStatus(t('settings.about.copied'));
    } catch {
      copyDiagnosticsFallback(diagnosticsText);
      setSaveStatus(t('settings.about.copy_failed'));
    }
  };

  const copyDiagnosticsFallback = (text) => {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.setAttribute('readonly', 'readonly');
    textArea.style.position = 'fixed';
    textArea.style.left = '-9999px';
    document.body.appendChild(textArea);
    textArea.select();
    try {
      document.execCommand?.('copy');
    } finally {
      document.body.removeChild(textArea);
    }
  };

  const renderGeneral = () => (
    <section className="settings-section settings-general">
      <SettingsRow label={t('settings.general.language')}>
        <select
          aria-label={t('settings.general.language')}
          className="settings-input"
          value={form.displayLanguage}
          onChange={(event) => setForm((prev) => ({ ...prev, displayLanguage: event.target.value }))}
        >
          {LANGUAGE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.labelKey)}
            </option>
          ))}
        </select>
      </SettingsRow>
      <SettingsRow label={t('settings.general.system_locale')}>
        <span>{systemLocale}</span>
      </SettingsRow>
      <SettingsRow label={t('settings.general.chinese_font')}>
        <select
          aria-label={t('settings.general.chinese_font')}
          aria-describedby="settings-chinese-font-hint"
          className="settings-input settings-chinese-font-select"
          value={form.chineseFontFamily}
          onChange={(event) => setForm((prev) => ({ ...prev, chineseFontFamily: event.target.value }))}
        >
          {CHINESE_FONT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
        <span id="settings-chinese-font-hint" className="settings-status-line">{t('settings.general.chinese_font_hint')}</span>
      </SettingsRow>
      <SettingsRow label={t('settings.general.font_size')}>
        <span className="appearance-size">
          <span className="appearance-size-toolbar">
            <span className="appearance-scale">
              <span aria-hidden="true">A</span>
              <input
                id="settings-font-size"
                type="range"
                min={MIN_FONT_SIZE_PERCENT}
                max={MAX_FONT_SIZE_PERCENT}
                step={form.fontSizePercent % 5 === 0 ? 5 : 1}
                value={form.fontSizePercent}
                style={{ '--appearance-level': `${(form.fontSizePercent - MIN_FONT_SIZE_PERCENT) * 100 / (MAX_FONT_SIZE_PERCENT - MIN_FONT_SIZE_PERCENT)}%` }}
                aria-label={t('settings.general.font_size')}
                aria-valuetext={`${form.fontSizePercent}%`}
                disabled={saving || !state}
                onChange={(event) => {
                  const fontSizePercent = event.target.valueAsNumber;
                  setForm((prev) => ({ ...prev, fontSizePercent }));
                }}
              />
              <span aria-hidden="true">A</span>
            </span>
            <span className="appearance-size-actions">
              <output htmlFor="settings-font-size">{form.fontSizePercent}%</output>
              <button
                type="button"
                className="appearance-reset"
                aria-label={t('settings.general.font_size_reset_label')}
                disabled={saving || !state || form.fontSizePercent === DEFAULT_FONT_SIZE_PERCENT}
                onClick={() => setForm((prev) => ({ ...prev, fontSizePercent: DEFAULT_FONT_SIZE_PERCENT }))}
              >
                {t('settings.general.font_size_reset')}
              </button>
            </span>
          </span>
          <span className="appearance-preview">
            <span style={{ fontFamily: getFontFamilies(form.chineseFontFamily).main, fontSize: `${form.fontSizePercent}%` }}>
              {t('settings.general.font_size_sample')}
            </span>
          </span>
        </span>
      </SettingsRow>
      <SettingsRow label={t('settings.general.theme')}>
        <div className="settings-segmented">
          {THEME_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={form.themeMode === option.value ? 'is-active' : ''}
              aria-pressed={form.themeMode === option.value}
              onClick={() => updateThemeMode(option.value)}
            >
              {t(option.labelKey)}
            </button>
          ))}
        </div>
      </SettingsRow>
      <SettingsRow label={t('settings.general.reduce_transparency')}>
        <label className="appearance-transparency">
          <input
            id="settings-reduce-transparency"
            role="switch"
            type="checkbox"
            aria-label={t('settings.general.reduce_transparency')}
            aria-describedby="settings-reduce-transparency-hint"
            checked={form.reduceTransparency}
            disabled={saving || !state}
            onChange={(event) => {
              const reduceTransparency = event.target.checked;
              setForm((prev) => ({ ...prev, reduceTransparency }));
            }}
          />
          <span id="settings-reduce-transparency-hint">{t('settings.general.reduce_transparency_hint')}</span>
        </label>
      </SettingsRow>
      <SettingsRow label={t('settings.general.startup')}>
        <label className="settings-checkbox-row appearance-transparency">
          <input
            type="checkbox"
            role="switch"
            checked={form.launchAtLogin}
            onChange={(event) => setForm((prev) => ({ ...prev, launchAtLogin: event.target.checked }))}
          />
          <span>{t('settings.general.launch_at_login')}</span>
        </label>
      </SettingsRow>
    </section>
  );

  const renderProvider = () => (
    <section className="settings-section settings-provider-section">
      <div className="settings-provider-layout">
        <div className="settings-provider-list">
          <div className="settings-provider-list-header">
            <span>{t('settings.provider.providers')}</span>
            <button type="button" className="settings-icon-button" onClick={addProvider} title={t('settings.provider.add')}>
              <Plus size={16} />
            </button>
          </div>
          {providerRoutes.map((route) => {
            const provider = form.providerConfig.providers[route];
            return (
              <button
                key={route}
                type="button"
                className={`settings-provider-item${route === currentProviderRoute ? ' is-active' : ''}`}
                onClick={() => {
                  setActiveProviderRoute(route);
                  setProviderRouteDraft(route);
                }}
              >
                <span className="settings-provider-name">{provider.name || route}</span>
                <span className="settings-provider-meta">
                  {provider.enabled ? t('settings.provider.enabled') : t('settings.provider.disabled')}
                  {form.providerConfig.selected_provider === route ? ` | ${t('settings.provider.default')}` : ''}
                </span>
              </button>
            );
          })}
        </div>

        <div className="settings-provider-editor">
          <div className="settings-provider-editor-actions">
            <button
              type="button"
              className="secondary-button settings-small-button"
              onClick={() => setDefaultProvider(currentProviderRoute)}
              disabled={form.providerConfig.selected_provider === currentProviderRoute}
            >
              <Star size={15} />
              {t('settings.provider.set_default')}
            </button>
            <button
              type="button"
              className="secondary-button settings-small-button"
              onClick={() => toggleProviderEnabled(currentProviderRoute)}
            >
              {currentProvider.enabled ? t('settings.provider.disable') : t('settings.provider.enable')}
            </button>
            <ConfirmButton
              key={currentProviderRoute}
              className="secondary-button settings-small-button danger"
              heading={t('settings.provider.delete_title')}
              message={t('settings.provider.delete_confirm', { name: currentProvider.name || currentProviderRoute })}
              action={t('settings.provider.delete')}
              onConfirm={() => confirmProviderDelete(currentProviderRoute)}
            >
              <Trash2 size={15} />
              {t('settings.provider.delete')}
            </ConfirmButton>
          </div>
          <SettingsRow label={t('settings.provider.name')}>
            <input
              aria-label={t('settings.provider.name')}
              className="settings-input"
              value={currentProvider.name}
              onChange={(event) => updateProvider('name', event.target.value)}
            />
          </SettingsRow>
          <SettingsRow label={t('settings.provider.route')}>
            <input
              aria-label={t('settings.provider.route')}
              className="settings-input"
              value={providerRouteDraft}
              onChange={(event) => setProviderRouteDraft(event.target.value)}
              onBlur={commitProviderRoute}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.currentTarget.blur();
                }
              }}
            />
          </SettingsRow>
          <SettingsRow label={t('settings.provider.base_url')}>
            <input
              aria-label={t('settings.provider.base_url')}
              className="settings-input"
              value={currentProvider.base_url}
              onChange={(event) => updateProvider('base_url', event.target.value)}
            />
          </SettingsRow>
          <SettingsRow label={t('settings.provider.api_key')}>
            <span className="settings-secret-input">
              <input
                aria-label={t('settings.provider.api_key')}
                className="settings-input"
                type={showApiKey ? 'text' : 'password'}
                value={currentProvider.api_key}
                onChange={(event) => updateProvider('api_key', event.target.value)}
              />
              <button
                type="button"
                className="settings-icon-button"
                onClick={() => setShowApiKey((prev) => !prev)}
                title={t(showApiKey ? 'settings.provider.hide_key' : 'settings.provider.show_key')}
              >
                {showApiKey ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </span>
          </SettingsRow>
          <SettingsRow label={t('settings.provider.model')}>
            <span className="settings-secret-input">
              <ModelSelectControl
                label={t('settings.provider.model')}
                value={currentProvider.model}
                models={currentProvider.models}
                placeholder="gpt-5.5"
                onChange={(model) => updateProvider('model', model)}
              />
              <button
                type="button"
                className="settings-icon-button"
                onClick={refreshProviderModels}
                disabled={refreshingModels}
                title={t('settings.provider.refresh_models')}
              >
                <RefreshCw size={16} />
              </button>
            </span>
          </SettingsRow>
          <div className="settings-status-line">
            <Info size={16} />
            {currentProvider.last_refreshed_at
              ? t('settings.provider.last_refreshed', { value: currentProvider.last_refreshed_at })
              : t('settings.provider.not_refreshed')}
          </div>
        </div>
      </div>
    </section>
  );

  const renderProviderModeControl = (kind) => {
    const field = kind === 'voice' ? 'voiceProviderMode' : 'imageProviderMode';
    return (
      <SettingsRow label={t('settings.provider.mode')}>
        <div className="settings-segmented">
          {PROVIDER_MODE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={form[field] === option.value ? 'is-active' : ''}
              onClick={() => setForm((prev) => ({ ...prev, [field]: option.value }))}
            >
              {t(option.labelKey)}
            </button>
          ))}
        </div>
      </SettingsRow>
    );
  };

  const renderVoiceProvider = () => {
    const inheritAi = form.voiceProviderMode === 'inherit_ai';
    const effectiveBaseUrl = inheritAi ? (inheritedAiProvider?.base_url || '') : form.voiceBaseUrl;
    const effectiveApiKey = inheritAi
      ? (inheritedAiProvider ? '********' : '')
      : form.voiceApiKey;

    return (
      <section className="settings-section">
        {renderProviderModeControl('voice')}
        {inheritAi ? (
          <div className="settings-status-line">
            <Info size={16} />
            {t('settings.provider.inherited_from_ai', { name: inheritedAiProvider?.name || inheritedAiProvider?.route || '--' })}
          </div>
        ) : null}
        <SettingsRow label={t('settings.voice_provider.base_url')}>
          <input
            aria-label={t('settings.voice_provider.base_url')}
            className="settings-input"
            value={effectiveBaseUrl}
            disabled={inheritAi}
            placeholder="https://api.example.com/v1"
            onChange={(event) => setForm((prev) => ({ ...prev, voiceBaseUrl: event.target.value }))}
          />
        </SettingsRow>
        <SettingsRow label={t('settings.voice_provider.api_key')}>
          <span className="settings-secret-input">
            <input
              aria-label={t('settings.voice_provider.api_key')}
              className="settings-input"
              type={showVoiceApiKey ? 'text' : 'password'}
              value={effectiveApiKey}
              disabled={inheritAi}
              onChange={(event) => setForm((prev) => ({
                ...prev,
                voiceApiKey: event.target.value,
                voiceHasApiKey: Boolean(event.target.value),
              }))}
            />
            <button
              type="button"
              className="settings-icon-button"
              onClick={() => setShowVoiceApiKey((prev) => !prev)}
              title={t(showVoiceApiKey ? 'settings.provider.hide_key' : 'settings.provider.show_key')}
            >
              {showVoiceApiKey ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </span>
        </SettingsRow>
        <SettingsRow label={t('settings.voice_provider.model')}>
          <span className="settings-secret-input">
            <ModelSelectControl
              label={t('settings.voice_provider.model')}
              value={form.voiceModel}
              models={form.voiceModels}
              placeholder={DEFAULT_VOICE_MODEL}
              onChange={(model) => setForm((prev) => ({
                ...prev,
                voiceModel: model,
                voiceModels: normalizeModelList(prev.voiceModels, model),
              }))}
            />
            <button
              type="button"
              className="settings-icon-button"
              onClick={() => refreshSpecialProviderModels('voice')}
              disabled={refreshingSpecialModels === 'voice'}
              title={t('settings.provider.refresh_models')}
            >
              <RefreshCw size={16} />
            </button>
          </span>
        </SettingsRow>
        <div className="settings-status-line">
          <Info size={16} />
          {form.voiceLastRefreshedAt
            ? t('settings.provider.last_refreshed', { value: form.voiceLastRefreshedAt })
            : t('settings.provider.not_refreshed')}
        </div>
        <div className="settings-status-line">
          <Info size={16} />
          {t(inheritAi ? 'settings.provider.inherited_key_available' : 'settings.voice_provider.endpoint_hint')}
        </div>
        <div className="settings-status-line">
          <Info size={16} />
          {t('settings.voice_provider.test_hint')}
        </div>
      </section>
    );
  };

  const renderDataLogs = () => (
    <section className="settings-section">
      <div className="settings-path-grid">
        {PATH_LABELS.map(([pathKey, labelKey]) => (
          <div className="settings-path-row" key={pathKey}>
            <div>
              <div className="settings-path-label">{t(labelKey)}</div>
              <div className="settings-path-value">{state?.runtimePaths?.[pathKey] || '--'}</div>
            </div>
            {['config', 'history', 'logs'].includes(pathKey) ? (
              <button
                type="button"
                className="secondary-button settings-small-button"
                onClick={() => openPath(pathKey)}
              >
                <FolderOpen size={15} />
                {t('settings.paths.open')}
              </button>
            ) : null}
          </div>
        ))}
      </div>
      <div className="settings-status-line">
        <Info size={16} />
        {state?.migration?.completed
          ? t('settings.data_logs.migration_done', { path: state.migration.sourcePath || '--' })
          : t('settings.data_logs.migration_pending')}
      </div>
    </section>
  );

  const renderPerformance = () => (
    <section className="settings-section">
      <label className="settings-checkbox-row">
        <input
          type="checkbox"
          checked={form.actionPlanAutoGenerate}
          onChange={(event) => setForm((prev) => ({
            ...prev,
            actionPlanAutoGenerate: event.target.checked,
          }))}
        />
        <span>{t('settings.performance.action_plan_auto_generate')}</span>
      </label>
      <div className="settings-status-line">
        <Info size={16} />
        {t('settings.performance.action_plan_auto_generate_hint')}
      </div>
    </section>
  );

  const renderAbout = () => (
    <section className="settings-section">
      <div className="settings-about-grid">
        <div>{t('settings.about.version')}</div>
        <strong>{state?.app?.version || '--'}</strong>
        <div>{t('settings.about.build_date')}</div>
        <strong>{state?.app?.buildDate || '--'}</strong>
        <div>{t('settings.about.build_commit')}</div>
        <strong>{state?.app?.buildCommit || '--'}</strong>
        <div>{t('settings.about.mode')}</div>
        <strong>{state?.app?.mode || '--'}</strong>
        <div>{t('settings.about.backend_runtime')}</div>
        <strong>{state?.app?.backendRuntimePath || '--'}</strong>
        <div>{t('settings.about.data_dir')}</div>
        <strong>{state?.app?.dataDir || '--'}</strong>
      </div>
      <div className="settings-inline-actions">
        <button type="button" className="secondary-button" onClick={() => openPath('logs')}>
          <FolderOpen size={15} />
          {t('settings.paths.open_logs')}
        </button>
        <button type="button" className="secondary-button" onClick={copyDiagnostics}>
          <Copy size={15} />
          {t('settings.about.copy_diagnostics')}
        </button>
      </div>
      <div className="settings-diagnostics">
        <h3>{t('diagnostics.title')}</h3>
        <p>{t('diagnostics.privacy')}</p>
        {diagnosticsStatus?.available === false || !diagnosticsStatus?.directory ? <p>{t('diagnostics.unavailable')}</p> : <code>{diagnosticsStatus.directory}</code>}
        <div className="settings-inline-actions">
          <button type="button" className="secondary-button" onClick={openCrashRecords} disabled={!getPlatformAdapter().capabilities.diagnostics || diagnosticsStatus?.available === false}>
            <FolderOpen size={15} />{t('diagnostics.open')}
          </button>
        </div>
      </div>
    </section>
  );

  const renderActiveSection = () => {
    if (activeSection === 'general') {
      return renderGeneral();
    }
    if (activeSection === 'ai_provider') {
      return renderProvider();
    }
    if (activeSection === 'voice_provider') {
      return renderVoiceProvider();
    }
    if (activeSection === 'data_logs') {
      return renderDataLogs();
    }
    if (activeSection === 'performance') {
      return renderPerformance();
    }
    return renderAbout();
  };

  return (
    <div className="settings-page">
      <aside className="settings-sidebar">
        {SECTION_ORDER.map((section) => (
          <button
            key={section.key}
            type="button"
            className={activeSection === section.key ? 'is-active' : ''}
            aria-pressed={activeSection === section.key}
            onClick={() => setActiveSection(section.key)}
          >
            <section.icon aria-hidden="true" size={17} />
            {t(section.labelKey)}
          </button>
        ))}
      </aside>
      <div className="settings-content">
        <div className="settings-header">
          <div>
            <p className="settings-eyebrow">{t('settings.title')}</p>
            <h2>{t(SECTION_ORDER.find((section) => section.key === activeSection)?.labelKey || 'settings.title')}</h2>
          </div>
          <button type="button" className="settings-save-button" onClick={handleSave} disabled={saving || !state}>
            {saving ? <Check size={18} /> : <Save size={18} />}
            {saving ? t('settings.save.saving') : t('settings.save.button')}
          </button>
        </div>
        {renderActiveSection()}
        {saveStatus ? <div className="settings-save-status">{saveStatus}</div> : null}
      </div>
    </div>
  );
}
