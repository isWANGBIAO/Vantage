import { getPlatformAdapter } from './utils/platformAdapter';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { FontFamilyContext, getFontFamilies } from './utils/fontFamily.js';
import { Moon, Settings as SettingsIcon, Sun } from 'lucide-react';
import './App.css';
import appIcon from '../assets/icon.png';
import ActionPlanContainer from './components/ActionPlanContainer';
import OnboardingShell from './components/OnboardingShell';
import CrashDiagnosticsNotice from './components/CrashDiagnosticsNotice';
import { completeOnboardingSetup, loadOnboardingState, pickLegacyRoot } from './utils/onboardingState';
import { loadSettingsState, saveSettingsState } from './utils/settingsState';
import { resolveLegacyTabHash } from './utils/appNavigation.js';
import {
  DisplayLanguageProvider,
  useDisplayLanguage,
} from './context/DisplayLanguageContext.jsx';

function lazyWithPreload(factory) {
  const Component = lazy(factory);
  Component.preload = factory;
  return Component;
}

const Dashboard = lazyWithPreload(() => import('./components/Dashboard'));
const ProjectProgress = lazyWithPreload(() => import('./components/ProjectProgress'));
const ExpenseSheet = lazyWithPreload(() => import('./components/ExpenseSheet'));
const Plots = lazyWithPreload(() => import('./components/Plots'));
const SystemLogs = lazyWithPreload(() => import('./components/SystemLogs'));
const BodyAnalysis = lazyWithPreload(() => import('./components/BodyAnalysis'));
const ClothingFit = lazyWithPreload(() => import('./components/ClothingFit'));
const NeverStopPage = lazyWithPreload(() => import('./components/NeverStopPage'));
const Settings = lazyWithPreload(() => import('./components/Settings'));

const BACKGROUND_TAB_COMPONENTS = [
  Dashboard,
  ProjectProgress,
  ExpenseSheet,
  Plots,
  SystemLogs,
];

const NAV_ITEMS = [
  { key: 'dashboard', labelKey: 'app.nav.dashboard' },
  { key: 'action plan', labelKey: 'app.nav.action_plan' },
  { key: 'project progress', labelKey: 'app.nav.project_progress' },
  { key: 'expense sheet', labelKey: 'app.nav.expense_sheet' },
  { key: 'plots', labelKey: 'app.nav.plots' },
  { key: 'system logs', labelKey: 'app.nav.system_logs' },
  { key: 'body-analysis', labelKey: 'app.nav.body_analysis' },
  { key: 'clothing-fit', labelKey: 'app.nav.clothing_fit' },
  { key: 'never-stop', labelKey: 'app.nav.never_stop' },
];

const TAB_HASH_TO_KEY = Object.fromEntries([
  ...NAV_ITEMS.map((item) => [item.key.replaceAll(' ', '-'), item.key]),
  ['settings', 'settings'],
]);

const TAB_KEY_TO_HASH = Object.fromEntries([
  ...NAV_ITEMS.map((item) => [item.key, `#${item.key.replaceAll(' ', '-')}`]),
  ['settings', '#settings'],
]);

function getTabKeyFromHash(hash) {
  const normalizedHash = String(hash || '').replace(/^#/, '').trim().toLowerCase();
  return TAB_HASH_TO_KEY[normalizedHash] || resolveLegacyTabHash(normalizedHash);
}

function DisplayLanguageSelect() {
  const { displayLanguage, languageOptions, setDisplayLanguage, t } = useDisplayLanguage();

  return (
    <label className="app-language-control">
      <span className="app-language-label">{t('app.language.label')}</span>
      <select
        className="app-language-select"
        value={displayLanguage}
        aria-label={t('app.language.label')}
        onChange={(event) => {
          void setDisplayLanguage(event.target.value);
        }}
      >
        {languageOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function resolveSystemTheme() {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

function resolveEffectiveTheme(themeMode, systemTheme = 'dark') {
  if (themeMode === 'auto') {
    return systemTheme === 'light' ? 'light' : 'dark';
  }
  if (themeMode === 'light' || themeMode === 'dark') {
    return themeMode;
  }
  return 'dark';
}

function AppShell() {
  const { t, displayLanguage, setDisplayLanguage } = useDisplayLanguage();
  const [activeTab, setActiveTab] = useState(() => getTabKeyFromHash(window.location.hash) || 'action plan');
  const [neverStopVisited, setNeverStopVisited] = useState(() => getTabKeyFromHash(window.location.hash) === 'never-stop');
  const [clothingVisited, setClothingVisited] = useState(() => getTabKeyFromHash(window.location.hash) === 'clothing-fit');
  const [neverStopOpenRequest, setNeverStopOpenRequest] = useState(null);
  const [themeMode, setThemeMode] = useState(() => (
    localStorage.getItem('themeMode') || localStorage.getItem('theme') || 'dark'
  ));
  const [systemTheme, setSystemTheme] = useState(() => resolveSystemTheme());
  const theme = resolveEffectiveTheme(themeMode, systemTheme);
  const [settingsState, setSettingsState] = useState(null);
  const [chineseFontFamily, setChineseFontFamily] = useState('microsoft-yahei');
  const fontFamilies = useMemo(() => getFontFamilies(chineseFontFamily), [chineseFontFamily]);
  const [settingsError, setSettingsError] = useState(null);
  const settingsReady = Boolean(settingsState);
  const [backgroundTabsReady, setBackgroundTabsReady] = useState(false);
  const shouldRenderBackgroundTabs = backgroundTabsReady;
  const lastAppliedOnboardingLanguageRef = useRef(null);
  const [onboardingState, setOnboardingState] = useState(() => ({
    loading: true,
    completed: true,
    launchAtLogin: false,
    displayLanguage: 'system',
    providerConfigured: false,
    migrationCompleted: false,
    legacyRoot: null,
  }));
  const appLayoutClassName =
    getPlatformAdapter().capabilities.customTitleBar
      ? 'app-layout app-layout--electron'
      : 'app-layout';

  useEffect(() => {
    document.documentElement.style.setProperty('--font-main', fontFamilies.main);
    document.documentElement.style.setProperty('--font-mono', fontFamilies.mono);
  }, [fontFamilies]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('theme', theme);
    localStorage.setItem('themeMode', themeMode);
    void getPlatformAdapter().window.setTitleBarTheme(theme).catch((error) => {
      console.warn('Failed to apply native title bar theme.', error);
    });
  }, [theme, themeMode]);

  useEffect(() => {
    const syncActiveTabFromHash = () => {
      const nextTab = getTabKeyFromHash(window.location.hash) || 'action plan';
      setActiveTab(nextTab);
      if (nextTab === 'never-stop') setNeverStopVisited(true);
      if (nextTab === 'clothing-fit') setClothingVisited(true);
    };

    syncActiveTabFromHash();
    window.addEventListener('hashchange', syncActiveTabFromHash);
    return () => window.removeEventListener('hashchange', syncActiveTabFromHash);
  }, []);

  useEffect(() => {
    const neverStopBridge = window.vantagePlatform?.neverStop;
    if (typeof neverStopBridge?.onOpen !== 'function') return undefined;
    const unsubscribe = neverStopBridge.onOpen((event) => {
      const projectId = typeof event === 'string' ? event : event?.projectId || event?.selectedProjectId;
      setNeverStopOpenRequest({ projectId: projectId || null });
      setNeverStopVisited(true);
      setActiveTab('never-stop');
      if (window.location.hash !== '#never-stop') {
        window.history.pushState(null, '', '#never-stop');
      }
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    if (themeMode !== 'auto' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemThemeChange = () => {
      setSystemTheme(resolveSystemTheme());
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleSystemThemeChange);
      return () => mediaQuery.removeEventListener('change', handleSystemThemeChange);
    }

    mediaQuery.addListener(handleSystemThemeChange);
    return () => mediaQuery.removeListener(handleSystemThemeChange);
  }, [themeMode]);

  useEffect(() => {
    let cancelled = false;

    const initializeSettingsState = async () => {
      const nextState = await loadSettingsState();
      if (cancelled) {
        return;
      }
      if (nextState.settings?.theme) {
        const nextThemeMode = nextState.settings.themeMode || nextState.settings.theme;
        setThemeMode(nextThemeMode);
      }
      setSettingsState(nextState);
      setChineseFontFamily(nextState.settings?.chineseFontFamily || 'microsoft-yahei');
    };

    void initializeSettingsState().catch((error) => {
      console.warn('Failed to load backend settings.', error);
      if (!cancelled) setSettingsError(error.message || String(error));
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const initializeOnboardingState = async () => {
      try {
        const nextState = await loadOnboardingState();
        if (!cancelled) {
          setOnboardingState({
            loading: false,
            completed: nextState.completed,
            launchAtLogin: nextState.launchAtLogin,
            displayLanguage: nextState.displayLanguage,
            providerConfigured: nextState.providerConfigured,
            migrationCompleted: nextState.migrationCompleted,
            legacyRoot: nextState.legacyRoot,
          });
        }
      } catch (error) {
        if (!cancelled) {
          setOnboardingState((previous) => ({
            ...previous,
            loading: false,
            backendError: error.message || String(error),
          }));
        }
      }
    };

    void initializeOnboardingState();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    if (!settingsReady) {
      return undefined;
    }

    const preloadTabs = async () => {
      const results = await Promise.allSettled(BACKGROUND_TAB_COMPONENTS.map((Component) => Component.preload()));
      const failedPreloads = results.filter((result) => result.status === 'rejected');
      if (failedPreloads.length > 0) {
        console.warn('Some background tabs failed to preload.', failedPreloads);
      }
      if (!cancelled) {
        setBackgroundTabsReady(true);
      }
    };

    void preloadTabs();

    return () => {
      cancelled = true;
    };
  }, [settingsReady]);

  useEffect(() => {
    if (onboardingState.loading || !onboardingState.displayLanguage) {
      return;
    }

    if (lastAppliedOnboardingLanguageRef.current === onboardingState.displayLanguage) {
      return;
    }

    lastAppliedOnboardingLanguageRef.current = onboardingState.displayLanguage;

    if (onboardingState.displayLanguage !== displayLanguage) {
      void setDisplayLanguage(onboardingState.displayLanguage).catch((error) => {
        console.warn('Failed to synchronize display language.', error);
      });
    }
  }, [displayLanguage, onboardingState.displayLanguage, onboardingState.loading, setDisplayLanguage]);

  const handleToggleTheme = async () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setThemeMode(nextTheme);

    try {
      const currentState = settingsState || await loadSettingsState();
      const savedState = await saveSettingsState({
        displayLanguage,
        theme: nextTheme,
        themeMode: nextTheme,
        launchAtLogin: Boolean(currentState.settings?.launchAtLogin),
        actionPlanAutoGenerate: currentState.settings?.actionPlanAutoGenerate !== false,
        voiceProviderMode: currentState.settings?.voiceProviderMode,
        voiceBaseUrl: currentState.settings?.voiceBaseUrl,
        voiceApiKey: currentState.settings?.voiceApiKey,
        voiceModel: currentState.settings?.voiceModel,
        voiceModels: currentState.settings?.voiceModels,
        voiceLastRefreshedAt: currentState.settings?.voiceLastRefreshedAt,
        imageProviderMode: currentState.settings?.imageProviderMode,
        imageBaseUrl: currentState.settings?.imageBaseUrl,
        imageApiKey: currentState.settings?.imageApiKey,
        imageModel: currentState.settings?.imageModel,
        imageModels: currentState.settings?.imageModels,
        imageLastRefreshedAt: currentState.settings?.imageLastRefreshedAt,
      });
      setSettingsState(savedState);
    } catch (error) {
      console.warn('Failed to persist theme setting.', error);
    }
  };

  const handleCompleteOnboarding = async (submission) => {
    const result = await completeOnboardingSetup(submission);
    const nextState = await loadOnboardingState();
    setOnboardingState({
      loading: false,
      completed: nextState.completed,
      launchAtLogin: nextState.launchAtLogin,
      displayLanguage: nextState.displayLanguage,
      providerConfigured: nextState.providerConfigured,
      migrationCompleted: nextState.migrationCompleted,
      legacyRoot: nextState.legacyRoot,
    });
    return result;
  };

  const handlePickLegacyRoot = async () => pickLegacyRoot();

  const handleSettingsApplied = (settings) => {
    if (settings?.chineseFontFamily) setChineseFontFamily(settings.chineseFontFamily);
    if (settings?.themeMode || settings?.theme) {
      const nextThemeMode = settings.themeMode || settings.theme || themeMode;
      setThemeMode(nextThemeMode);
    }
    if (settings?.displayLanguage) {
      void setDisplayLanguage(settings.displayLanguage).catch((error) => {
        console.warn('Failed to synchronize display language.', error);
      });
    }
    if (settings) {
      setSettingsState((prev) => ({
        ...(prev || {}),
        settings: {
          ...(prev?.settings || {}),
          ...settings,
        },
      }));
    }
  };

  const handleNavTabChange = (tabKey) => {
    if (tabKey === 'clothing-fit') setClothingVisited(true);
    setActiveTab(tabKey);
    if (tabKey === 'never-stop') setNeverStopVisited(true);
    const nextHash = TAB_KEY_TO_HASH[tabKey];

    if (nextHash && window.location.hash !== nextHash) {
      window.history.pushState(null, '', nextHash);
    }
  };

  const showOnboardingShell = !onboardingState.loading && !onboardingState.completed;

  if (onboardingState.backendError || settingsError) {
    return (
      <div className={appLayoutClassName}>
        <main className="app-container onboarding-loading-shell">
          <div className="glass-panel onboarding-loading-card">
            <div className="onboarding-eyebrow">{t('app.loading.eyebrow')}</div>
            <h1 className="onboarding-title">{t('app.loading.title')}</h1>
            <p className="onboarding-description">
              {t('app.loading.failed', { error: onboardingState.backendError || settingsError })}
            </p>
            <button type="button" onClick={() => window.location.reload()}>
              {t('project_progress.retry')}
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (onboardingState.loading) {
    return (
      <div className={appLayoutClassName}>
        <main className="app-container onboarding-loading-shell">
          <div className="glass-panel onboarding-loading-card">
            <div className="onboarding-eyebrow">{t('app.loading.eyebrow')}</div>
            <h1 className="onboarding-title">{t('app.loading.title')}</h1>
            <p className="onboarding-description">{t('app.loading.description')}</p>
          </div>
        </main>
      </div>
    );
  }

  if (showOnboardingShell) {
    return (
      <OnboardingShell
        displayLanguage={displayLanguage}
        initialLaunchAtLogin={onboardingState.launchAtLogin}
        initialLegacyRoot={onboardingState.legacyRoot}
        initialProviderConfigured={onboardingState.providerConfigured}
        initialMigrationCompleted={onboardingState.migrationCompleted}
        onComplete={handleCompleteOnboarding}
        onDisplayLanguageChange={setDisplayLanguage}
        onPickLegacyRoot={handlePickLegacyRoot}
      />
    );
  }

  return (
    <FontFamilyContext.Provider value={fontFamilies}>
    <div className={appLayoutClassName}>
      <header
        className="app-header"
        style={{
          background: theme === 'dark' ? 'rgba(5, 5, 8, 0.9)' : 'rgba(255, 255, 255, 0.95)',
        }}
      >
        <div className="app-brand">
          <img
            src={appIcon}
            alt=""
            style={{
              width: '32px',
              height: '32px',
              objectFit: 'contain',
            }}
          />
          <h1 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0, letterSpacing: '0.5px' }}>
            Vantage
          </h1>
        </div>

        <div className="app-header-actions">
          <nav className="app-nav">
            {NAV_ITEMS.map((item) => {
              const isActive = item.key === activeTab;

                return (
                  <a
                    key={item.key}
                    href={`#${item.key.replaceAll(' ', '-')}`}
                    aria-current={isActive ? 'page' : undefined}
                    className={`app-nav-link ${isActive ? 'active-nav' : ''}`}
                    style={{
                    color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                    fontWeight: isActive ? 600 : 400,
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    handleNavTabChange(item.key);
                  }}
                >
                  {t(item.labelKey)}
                </a>
              );
            })}
          </nav>

          <DisplayLanguageSelect />

          <button
            className="settings-entry-button"
            data-active={activeTab === 'settings' ? 'true' : 'false'}
            onClick={() => handleNavTabChange('settings')}
            title={t('app.nav.settings')}
            aria-label={t('app.nav.settings')}
          >
            <SettingsIcon size={18} />
            <span>{t('app.nav.settings')}</span>
          </button>

          <button
            className="theme-toggle"
            data-next-theme={theme === 'dark' ? 'light' : 'dark'}
            onClick={handleToggleTheme}
            title={t(theme === 'dark' ? 'app.theme.switch_to_light' : 'app.theme.switch_to_dark')}
            aria-label={t(theme === 'dark' ? 'app.theme.switch_to_light' : 'app.theme.switch_to_dark')}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            <span>{t(theme === 'dark' ? 'settings.general.theme_light' : 'settings.general.theme_dark')}</span>
          </button>
        </div>
      </header>

      <main className="app-container app-main">
        <CrashDiagnosticsNotice />
        <Suspense fallback={null}>
          {(activeTab === 'dashboard' || shouldRenderBackgroundTabs) ? (
            <div style={{ display: activeTab === 'dashboard' ? 'block' : 'none' }}>
              <Dashboard isVisible={activeTab === 'dashboard'} />
            </div>
          ) : null}
        </Suspense>
        <div style={{ display: activeTab === 'action plan' ? 'block' : 'none', height: '100%' }}>
          <ActionPlanContainer isVisible={activeTab === 'action plan'} />
        </div>
        <Suspense fallback={null}>
          {(activeTab === 'project progress' || shouldRenderBackgroundTabs) ? (
            <div style={{ display: activeTab === 'project progress' ? 'block' : 'none', height: '100%' }}>
              <ProjectProgress />
            </div>
          ) : null}
        </Suspense>
        <Suspense fallback={null}>
          {(activeTab === 'expense sheet' || shouldRenderBackgroundTabs) ? (
            <div style={{ display: activeTab === 'expense sheet' ? 'block' : 'none' }}>
              <ExpenseSheet theme={theme} isVisible={activeTab === 'expense sheet'} />
            </div>
          ) : null}
        </Suspense>
        <Suspense fallback={null}>
          {(activeTab === 'plots' || shouldRenderBackgroundTabs) ? (
            <div style={{ display: activeTab === 'plots' ? 'block' : 'none' }}>
              <Plots theme={theme} isVisible={activeTab === 'plots'} />
            </div>
          ) : null}
        </Suspense>
        <Suspense fallback={null}>
          {(activeTab === 'system logs' || shouldRenderBackgroundTabs) ? (
            <div style={{ display: activeTab === 'system logs' ? 'block' : 'none' }}>
              <SystemLogs isVisible={activeTab === 'system logs'} />
            </div>
          ) : null}
        </Suspense>
        <Suspense fallback={null}>
          {activeTab === 'body-analysis' ? (
            <BodyAnalysis theme={theme} />
          ) : null}
        </Suspense>
        <Suspense fallback={null}>
          {(activeTab === 'clothing-fit' || clothingVisited) ? <div style={{ display: activeTab === 'clothing-fit' ? 'block' : 'none' }}><ClothingFit /></div> : null}
        </Suspense>
        <Suspense fallback={null}>
          {(activeTab === 'never-stop' || neverStopVisited) ? (
            <div style={{ display: activeTab === 'never-stop' ? 'block' : 'none' }}>
              <NeverStopPage isVisible={activeTab === 'never-stop'} openRequest={neverStopOpenRequest} />
            </div>
          ) : null}
        </Suspense>
        <Suspense fallback={null}>
          {activeTab === 'settings' ? (
            <Settings currentTheme={theme} currentThemeMode={themeMode} onSettingsApplied={handleSettingsApplied} />
          ) : null}
        </Suspense>
      </main>

      {activeTab !== 'plots' &&
        activeTab !== 'action plan' &&
        activeTab !== 'body-analysis' &&
        activeTab !== 'clothing-fit' &&
        activeTab !== 'expense sheet' &&
        activeTab !== 'system logs' &&
        activeTab !== 'settings' &&
        activeTab !== 'never-stop' &&
        activeTab !== 'project progress' && (
          <footer
            style={{
              padding: '2rem',
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontSize: '0.85rem',
              borderTop: '1px solid var(--border-color)',
              marginTop: 'auto',
            }}
          >
            {t('app.footer.copyright')}
          </footer>
        )}
    </div>
    </FontFamilyContext.Provider>
  );
}

export default function App() {
  return (
    <DisplayLanguageProvider>
      <AppShell />
    </DisplayLanguageProvider>
  );
}
