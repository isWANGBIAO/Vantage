import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { redactSensitiveText } from '../utils/sensitiveText';
import {
  BarChart3,
  CalendarRange,
  ClipboardList,
  Coins,
  Copy,
  Clock,
  HandCoins,
  RefreshCw,
  Sparkles,
  TableProperties,
  Undo2,
  Wallet,
  X,
} from 'lucide-react';
import {
  getReasoningOptionsForModel,
  loadStoredActionPlanReasoningEffort,
  normalizeReasoningEffortForModel,
  saveActionPlanReasoningEffort,
} from '../utils/actionPlanReasoning';
import {
  buildModelOptionsFromCatalog,
  findModelOption,
  persistPreferredModelOption,
  resolvePreferredModelOption,
} from '../utils/llmModelCatalog';
import {
  isFastModeSupportedForModel,
  loadStoredFastModeEnabled,
  resolveFastServiceTier,
  saveFastModeEnabled,
} from '../utils/modelServiceTier';
import { fetchBackend, fetchBackendJson } from '../utils/backendRequest';
import './ExpenseSheet.css';
import { buildExpenseSheetViewModel } from './expenseSheetModel.js';
import PlotChartCard from './PlotChartCard.jsx';
import { useDisplayLanguage } from '../context/DisplayLanguageContext.jsx';
import { localizeExpenseSuggestion } from '../utils/expenseLocalization.js';

const KPI_HINT_KEYS = {
  cashAndStock: 'expense.kpi_hint.cash_and_stock',
  dailyBurn: 'expense.kpi_hint.daily_burn',
  requiredBudget: 'expense.kpi_hint.required_budget',
  coverageDays: 'expense.kpi_hint.coverage_days',
};

const KPI_LABEL_KEYS = {
  cashAndStock: 'expense.kpi.cash_and_stock',
  dailyBurn: 'expense.kpi.daily_burn',
  requiredBudget: 'expense.kpi.required_budget',
  coverageDays: 'expense.kpi.coverage_days',
};

const COPY_FEEDBACK_DURATION_MS = 1500;
const PURCHASE_RECOMMENDATION_COUNT_STORAGE_KEY = 'expense_purchase_recommendation_count';
const DEFAULT_PURCHASE_RECOMMENDATION_COUNT = 12;
const MIN_PURCHASE_RECOMMENDATION_COUNT = 3;
const MAX_PURCHASE_RECOMMENDATION_COUNT = 30;

function normalizePurchaseRecommendationCount(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_PURCHASE_RECOMMENDATION_COUNT;
  }
  return Math.min(MAX_PURCHASE_RECOMMENDATION_COUNT, Math.max(MIN_PURCHASE_RECOMMENDATION_COUNT, parsed));
}

function loadStoredPurchaseRecommendationCount(storage = globalThis.localStorage) {
  return normalizePurchaseRecommendationCount(storage?.getItem?.(PURCHASE_RECOMMENDATION_COUNT_STORAGE_KEY));
}

function savePurchaseRecommendationCount(value, storage = globalThis.localStorage) {
  const normalized = normalizePurchaseRecommendationCount(value);
  storage?.setItem?.(PURCHASE_RECOMMENDATION_COUNT_STORAGE_KEY, String(normalized));
  return normalized;
}

function getPurchaseRecommendationMode(item) {
  return item?.recommendation_mode === 'random' ? 'random' : 'contextual';
}

async function writeTextWithFallback(content) {
  if (!content) {
    return false;
  }

  if (
    globalThis.navigator?.clipboard
    && typeof globalThis.navigator.clipboard.writeText === 'function'
  ) {
    await globalThis.navigator.clipboard.writeText(content);
    return true;
  }

  const documentRef = globalThis.document;
  if (!documentRef?.createElement || !documentRef.body || typeof documentRef.execCommand !== 'function') {
    return false;
  }

  const textarea = documentRef.createElement('textarea');
  textarea.value = content;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  documentRef.body.appendChild(textarea);
  textarea.select();

  try {
    return documentRef.execCommand('copy');
  } finally {
    documentRef.body.removeChild(textarea);
  }
}

function formatNumber(value, locale, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) return '--';
  if (typeof value === 'number') {
    return value.toLocaleString(locale, { maximumFractionDigits: digits });
  }
  return value;
}

function formatCurrency(value, locale) {
  if (value === null || value === undefined || Number.isNaN(value)) return '--';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'CNY',
    maximumFractionDigits: 2,
  }).format(value);
}

function formatDays(value, locale, t) {
  if (value === null || value === undefined || Number.isNaN(value)) return '--';
  return t('expense.days_value', { value: formatNumber(value, locale, 1) });
}

function formatMetricValue(item, locale, t) {
  if (item.unit === 'currency') return formatCurrency(item.value, locale);
  if (item.unit === 'days') return formatDays(item.value, locale, t);
  return formatNumber(item.value, locale);
}

function formatDateTime(value, locale) {
  if (!value) return '--';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(locale, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function compactWorkbookPath(fullPath) {
  const value = String(fullPath || '').trim();
  if (!value) return '';
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts.slice(-2).join(' / ') || value;
}

function normalizePurchaseItemName(value) {
  return String(value || '').trim().toLocaleLowerCase();
}

function removePurchaseItemFromGroups(groups, groupKey, itemName) {
  const targetName = normalizePurchaseItemName(itemName);
  return (groups || []).map((group) => {
    if (group.key !== groupKey || !targetName) {
      return group;
    }

    return {
      ...group,
      items: (group.items || []).filter((item) => normalizePurchaseItemName(item.name) !== targetName),
    };
  });
}

function SectionHeader({ icon, title, description }) {
  const IconComponent = icon;

  return (
    <div className="expense-section-header">
      <div className="expense-section-heading">
        <span className="expense-section-icon">
          <IconComponent size={16} />
        </span>
        <div>
          <h3>{title}</h3>
          {description ? <p>{description}</p> : null}
        </div>
      </div>
    </div>
  );
}

function MetricRow({ label, value, hint }) {
  return (
    <div className="expense-metric-row">
      <span>{label}</span>
      <strong>{value}</strong>
      {hint ? <span className="expense-metric-hint">{hint}</span> : null}
    </div>
  );
}

function SheetTable({ sheet, t }) {
  return (
    <div
      className="expense-raw-sheet"
      role="tabpanel"
      id={`expense-raw-sheet-${sheet.name}`}
      aria-labelledby={`expense-raw-tab-${sheet.name}`}
    >
      <div className="expense-raw-sheet-header">
        <div>
          <h3>{sheet.name}</h3>
          <p>{t('expense.raw_sheet_rows', {
            count: sheet.row_count,
            suffix: sheet.truncated ? t('expense.raw_sheet_truncated') : '',
          })}</p>
        </div>
      </div>
      <div className="expense-table-scroll">
        <table className="expense-table">
          <thead>
            <tr>
              {sheet.columns.map((col, idx) => (
                <th key={idx}>{col}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex}>
                    {cell === null || cell === undefined || cell === '' ? '--' : String(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function ExpenseSheet({ theme = 'dark', isVisible = true }) {
  const { effectiveLanguage, languageReady, t } = useDisplayLanguage();
  const [data, setData] = useState(null);
  const [balanceChart, setBalanceChart] = useState(null);
  const [balanceChartError, setBalanceChartError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeRawSheet, setActiveRawSheet] = useState('');
  const [copyJsonStatus, setCopyJsonStatus] = useState('idle');
  const [purchaseRecommendations, setPurchaseRecommendations] = useState(null);
  const [purchaseLoading, setPurchaseLoading] = useState(true);
  const [purchaseError, setPurchaseError] = useState('');
  const [purchaseGenerating, setPurchaseGenerating] = useState(false);
  const [purchaseCopyStatus, setPurchaseCopyStatus] = useState('idle');
  const [purchaseRecommendationCount, setPurchaseRecommendationCount] = useState(() => loadStoredPurchaseRecommendationCount());
  const [availableModels, setAvailableModels] = useState([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [modelPreferenceSaving, setModelPreferenceSaving] = useState(false);
  const modelPreferenceSavingRef = useRef(false);
  const [selectedReasoningEffort, setSelectedReasoningEffort] = useState(() => loadStoredActionPlanReasoningEffort());
  const [fastModeEnabled, setFastModeEnabled] = useState(() => loadStoredFastModeEnabled());
  const [dismissedPurchaseItems, setDismissedPurchaseItems] = useState([]);
  const [showDismissedPurchaseItems, setShowDismissedPurchaseItems] = useState(false);
  const dismissedListId = useId();
  const [dismissedPurchaseCount, setDismissedPurchaseCount] = useState(0);
  const copyStatusResetRef = useRef(null);
  const purchaseCopyStatusResetRef = useRef(null);
  const purchaseRequestRef = useRef(null);
  const visiblePurchaseLanguageRef = useRef(null);
  visiblePurchaseLanguageRef.current = isVisible && languageReady ? effectiveLanguage : null;
  const purchaseGenericError = t('expense.error.generic');
  const purchaseLanguageMismatch = t('expense.purchase.language_mismatch');
  const selectedModelOption = findModelOption(availableModels, selectedModel);
  const reasoningOptions = getReasoningOptionsForModel(selectedModelOption?.model);
  const displayedReasoningEffort = normalizeReasoningEffortForModel(
    selectedReasoningEffort,
    selectedModelOption?.model,
  );
  const fastModeSupported = isFastModeSupportedForModel(selectedModelOption?.model);

  const fetchDismissedPurchaseItems = useCallback(async () => {
    try {
      const payload = await fetchBackendJson('/api/v1/finance/purchase-recommendations/dismissed', {
        retryPolicy: 'load',
      });
      setDismissedPurchaseItems(Array.isArray(payload?.items) ? payload.items : []);
      setDismissedPurchaseCount(Number(payload?.count) || 0);
    } catch {
      setDismissedPurchaseItems([]);
      setDismissedPurchaseCount(0);
    }
  }, []);

  const applyModelCatalog = useCallback((payload) => {
    const options = buildModelOptionsFromCatalog(payload);
    setAvailableModels(options);
    if (options.length === 0) {
      setSelectedModel('');
      return;
    }
    const nextModel = (
      resolvePreferredModelOption(options)
      || findModelOption(options, payload?.default_model)
      || options[0]
    );
    setSelectedModel(nextModel.id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadModels = async () => {
      try {
        const payload = await fetchBackendJson('/api/v1/models', { retryPolicy: 'load' });
        if (!cancelled) {
          applyModelCatalog(payload);
        }
      } catch {
        if (!cancelled) {
          setAvailableModels([]);
          setSelectedModel('');
        }
      }
    };

    void loadModels();
    const handleModelCatalogUpdated = (event) => {
      applyModelCatalog(event.detail);
    };
    window.addEventListener('vantage:llm-models-updated', handleModelCatalogUpdated);
    const handlePreferenceUpdated = (event) => {
      setSelectedModel(event.detail.id);
      setAvailableModels((options) => options.map((item) => ({ ...item, is_default: item.id === event.detail.id })));
    };
    window.addEventListener('vantage:llm-model-preference-updated', handlePreferenceUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener('vantage:llm-models-updated', handleModelCatalogUpdated);
      window.removeEventListener('vantage:llm-model-preference-updated', handlePreferenceUpdated);
    };
  }, [applyModelCatalog]);

  const buildPurchaseRequestConfig = useCallback(() => {
    const normalizedCount = normalizePurchaseRecommendationCount(purchaseRecommendationCount);
    const effectiveFastMode = fastModeEnabled && isFastModeSupportedForModel(selectedModelOption?.model);
    const serviceTier = resolveFastServiceTier({
      fastModeEnabled: effectiveFastMode,
      model: selectedModelOption?.model,
    });
    const config = {
      recommendation_count: normalizedCount,
      reasoning_effort: displayedReasoningEffort,
      output_language: effectiveLanguage,
    };
    if (selectedModelOption?.model) {
      config.model = selectedModelOption.model;
    }
    if (selectedModelOption?.provider_route) {
      config.provider_route = selectedModelOption.provider_route;
    }
    if (serviceTier) {
      config.service_tier = serviceTier;
    }
    return config;
  }, [
    displayedReasoningEffort,
    effectiveLanguage,
    fastModeEnabled,
    purchaseRecommendationCount,
    selectedModelOption,
  ]);

  const buildPurchaseRecommendationUrl = useCallback(() => {
    const config = buildPurchaseRequestConfig();
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(config)) {
      if (value !== null && value !== undefined && value !== '') {
        params.set(key, String(value));
      }
    }
    const query = params.toString();
    return query
      ? `/api/v1/finance/purchase-recommendations?${query}`
      : '/api/v1/finance/purchase-recommendations';
  }, [buildPurchaseRequestConfig]);

  const fetchPurchaseRecommendations = useCallback(async ({ regenerate = false } = {}) => {
    if (visiblePurchaseLanguageRef.current !== effectiveLanguage) return;
    purchaseRequestRef.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    purchaseRequestRef.current = controller;
    const isCurrent = () => !signal.aborted && purchaseRequestRef.current === controller
      && visiblePurchaseLanguageRef.current === effectiveLanguage;
    setPurchaseGenerating(regenerate);
    setPurchaseLoading(!regenerate);
    setPurchaseError('');

    try {
      const payload = regenerate
        ? await fetchBackendJson('/api/v1/finance/purchase-recommendations/regenerate', {
          method: 'POST',
          retryPolicy: 'mutation',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildPurchaseRequestConfig()),
        })
        : await fetchBackendJson(buildPurchaseRecommendationUrl(), {
          retryPolicy: 'load',
          signal,
        });
      if (!isCurrent()) return;
      if (payload?.status === 'error') {
        throw new Error(payload.details || payload.error || purchaseGenericError);
      }
      if (payload?.status === 'unavailable') {
        throw new Error(payload.source?.error || purchaseGenericError);
      }
      if (payload?.output_language !== effectiveLanguage) {
        throw new Error(purchaseLanguageMismatch);
      }
      setPurchaseRecommendations(payload);
      setDismissedPurchaseCount(Number(payload?.dismissed_count) || 0);
    } catch (err) {
      if (isCurrent()) setPurchaseError(redactSensitiveText(err.message || purchaseGenericError));
    } finally {
      if (isCurrent()) {
        purchaseRequestRef.current = null;
        setPurchaseLoading(false);
        setPurchaseGenerating(false);
      }
    }
  }, [buildPurchaseRecommendationUrl, buildPurchaseRequestConfig, effectiveLanguage, purchaseGenericError, purchaseLanguageMismatch]);

  const fetchData = useCallback(async (refresh = false) => {
    setIsLoading(true);
    setError('');
    setBalanceChartError('');

    try {
      if (refresh) {
        await fetchBackendJson('/api/v1/plots/refresh', {
          method: 'POST',
          retryPolicy: 'mutation',
        });
      }

      const plotsPromise = fetchBackendJson('/api/v1/plots/data')
        .then((payload) => ({ ok: true, payload }))
        .catch((err) => ({ ok: false, error: err.message || t('expense.error.load_chart') }));

      const [res, plotResult] = await Promise.all([
        fetchBackend('/api/v1/finance/balance-sheet', {
          retryPolicy: 'load',
          allowHttpError: true,
        }),
        plotsPromise,
      ]);

      if (!res.ok) {
        const payload = await res.json();
        throw new Error(payload.error || t('expense.error.load_sheet'));
      }

      const payload = await res.json();
      if (payload?.status === 'unavailable' || payload?.source?.available === false || payload?.error) {
        const sourcePath = String(payload?.source?.path || '');
        let message = redactSensitiveText(payload.error || payload.source?.error || t('expense.error.load_sheet'));
        if (sourcePath) message = message.split(sourcePath).join(sourcePath.split(/[\\/]/).pop() || 'Balance Sheet.xlsx');
        throw new Error(message);
      }
      setData(payload);

      if (plotResult.ok) {
        const nextChart = Array.isArray(plotResult.payload?.charts)
          ? plotResult.payload.charts.find((item) => item.id === 'balance') || null
          : null;

        setBalanceChart(nextChart);
        setBalanceChartError(nextChart ? '' : t('expense.error.chart_not_found'));
      } else {
        setBalanceChart(null);
        setBalanceChartError(plotResult.error);
      }
    } catch (err) {
      setData(null);
      setBalanceChart(null);
      setError(err.message || t('expense.error.generic'));
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [t]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (!isVisible || !languageReady) return undefined;
    void fetchPurchaseRecommendations();
    return () => purchaseRequestRef.current?.abort();
  }, [fetchPurchaseRecommendations, isVisible, languageReady]);

  useEffect(() => {
    void fetchDismissedPurchaseItems();
  }, [fetchDismissedPurchaseItems]);

  useEffect(() => () => {
    if (copyStatusResetRef.current) {
      clearTimeout(copyStatusResetRef.current);
    }
    if (purchaseCopyStatusResetRef.current) {
      clearTimeout(purchaseCopyStatusResetRef.current);
    }
  }, []);

  const viewModel = useMemo(() => buildExpenseSheetViewModel(data), [data]);

  useEffect(() => {
    if (!activeRawSheet || !viewModel.rawSheets.some((sheet) => sheet.name === activeRawSheet)) {
      setActiveRawSheet(viewModel.defaultRawSheetName);
    }
  }, [activeRawSheet, viewModel.defaultRawSheetName, viewModel.rawSheets]);

  const handleRefresh = () => {
    setIsRefreshing(true);
    void fetchData(true);
  };

  const scheduleCopyStatusReset = useCallback(() => {
    if (copyStatusResetRef.current) {
      clearTimeout(copyStatusResetRef.current);
    }

    copyStatusResetRef.current = setTimeout(() => {
      setCopyJsonStatus('idle');
      copyStatusResetRef.current = null;
    }, COPY_FEEDBACK_DURATION_MS);
  }, []);

  const handleCopyJson = useCallback(async () => {
    if (!data?.prompt_payload) {
      setCopyJsonStatus('failed');
      scheduleCopyStatusReset();
      return;
    }

    try {
      const copied = await writeTextWithFallback(JSON.stringify(data.prompt_payload));
      setCopyJsonStatus(copied ? 'copied' : 'failed');
    } catch {
      setCopyJsonStatus('failed');
    }

    scheduleCopyStatusReset();
  }, [data, scheduleCopyStatusReset]);

  const schedulePurchaseCopyStatusReset = useCallback(() => {
    if (purchaseCopyStatusResetRef.current) {
      clearTimeout(purchaseCopyStatusResetRef.current);
    }

    purchaseCopyStatusResetRef.current = setTimeout(() => {
      setPurchaseCopyStatus('idle');
      purchaseCopyStatusResetRef.current = null;
    }, COPY_FEEDBACK_DURATION_MS);
  }, []);

  const handleCopyPurchaseJson = useCallback(async () => {
    if (!purchaseRecommendations) {
      setPurchaseCopyStatus('failed');
      schedulePurchaseCopyStatusReset();
      return;
    }

    try {
      const copied = await writeTextWithFallback(JSON.stringify(purchaseRecommendations));
      setPurchaseCopyStatus(copied ? 'copied' : 'failed');
    } catch {
      setPurchaseCopyStatus('failed');
    }
    schedulePurchaseCopyStatusReset();
  }, [purchaseRecommendations, schedulePurchaseCopyStatusReset]);

  const handlePurchaseRecommendationCountChange = useCallback((event) => {
    setPurchaseRecommendationCount(savePurchaseRecommendationCount(event.target.value));
  }, []);

  const handlePurchaseModelChange = useCallback(async (event) => {
    if (modelPreferenceSavingRef.current) return;
    modelPreferenceSavingRef.current = true;
    setModelPreferenceSaving(true);
    const nextModel = event.target.value;
    try {
      const option = await persistPreferredModelOption(findModelOption(availableModels, nextModel), fetchBackendJson);
      setSelectedModel(option.id);
      window.dispatchEvent(new CustomEvent('vantage:llm-model-preference-updated', { detail: option }));
    } catch (error) {
      setPurchaseError(`模型选择保存失败，仍使用原模型：${redactSensitiveText(error.message || String(error))}`);
    } finally {
      modelPreferenceSavingRef.current = false;
      setModelPreferenceSaving(false);
    }
  }, [availableModels]);

  const handlePurchaseReasoningEffortChange = useCallback((event) => {
    const nextValue = saveActionPlanReasoningEffort(
      event.target.value,
      globalThis.localStorage,
      selectedModelOption?.model,
    );
    setSelectedReasoningEffort(nextValue);
  }, [selectedModelOption?.model]);

  const handlePurchaseFastModeChange = useCallback((event) => {
    setFastModeEnabled(saveFastModeEnabled(event.target.checked));
  }, []);

  const handleDismissPurchaseItem = useCallback(async (groupKey, item) => {
    if (!purchaseRecommendations || !item?.name) {
      return;
    }

    try {
      const payload = await fetchBackendJson('/api/v1/finance/purchase-recommendations/dismiss', {
        method: 'POST',
        retryPolicy: 'mutation',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cache_key: purchaseRecommendations.cache_key,
          group_key: groupKey,
          item,
        }),
      });
      const nextCount = Number(payload?.count ?? purchaseRecommendations.dismissed_count ?? dismissedPurchaseCount) || 0;
      setDismissedPurchaseCount(nextCount);
      if (payload?.item) {
        setDismissedPurchaseItems((current) => {
          const itemId = payload.item.id;
          if (itemId && current.some((item) => item.id === itemId)) {
            return current;
          }
          return [payload.item, ...current];
        });
      }
      setPurchaseRecommendations((current) => {
        if (!current) {
          return current;
        }
        return {
          ...current,
          dismissed_count: nextCount,
          recommendation_groups: removePurchaseItemFromGroups(
            current.recommendation_groups,
            groupKey,
            item.name,
          ),
        };
      });
    } catch (err) {
      setPurchaseError(err.message || t('expense.error.generic'));
    }
  }, [dismissedPurchaseCount, purchaseRecommendations, t]);

  const handleRestoreDismissedPurchaseItem = useCallback(async (itemId) => {
    if (!itemId) {
      return;
    }
    try {
      const payload = await fetchBackendJson(`/api/v1/finance/purchase-recommendations/dismissed/${itemId}`, {
        method: 'DELETE',
        retryPolicy: 'mutation',
      });
      const restoredItem = dismissedPurchaseItems.find((item) => item.id === itemId);
      setDismissedPurchaseItems((current) => current.filter((item) => item.id !== itemId));
      setDismissedPurchaseCount(Number(payload?.count) || 0);
      if (!Number(payload?.count)) setShowDismissedPurchaseItems(false);
      setPurchaseRecommendations((current) => (
        current
          ? {
            ...current,
            dismissed_count: Number(payload?.count) || 0,
            recommendation_groups: (current.recommendation_groups || []).map((group) => (
              group.key === restoredItem?.group_key
                && !(group.items || []).some((item) => normalizePurchaseItemName(item.name) === normalizePurchaseItemName(restoredItem.name))
                ? { ...group, items: [...(group.items || []), restoredItem] }
                : group
            )),
          }
          : current
      ));
    } catch (err) {
      setPurchaseError(err.message || t('expense.error.generic'));
    }
  }, [dismissedPurchaseItems, t]);

  const handleClearDismissedPurchaseItems = useCallback(async () => {
    try {
      await fetchBackendJson('/api/v1/finance/purchase-recommendations/dismissed', {
        method: 'DELETE',
        retryPolicy: 'mutation',
      });
      setDismissedPurchaseItems([]);
      setDismissedPurchaseCount(0);
      setShowDismissedPurchaseItems(false);
      await fetchPurchaseRecommendations();
    } catch (err) {
      setPurchaseError(err.message || t('expense.error.generic'));
    }
  }, [fetchPurchaseRecommendations, t]);

  const selectedRawSheet =
    viewModel.rawSheets.find((sheet) => sheet.name === activeRawSheet) || viewModel.rawSheets[0] || null;
  const compactSourcePath = compactWorkbookPath(viewModel.meta.fullPath);
  const copyJsonLabel = copyJsonStatus === 'copied'
    ? t('expense.copy_json_copied')
    : copyJsonStatus === 'failed'
      ? t('expense.copy_json_failed')
      : t('expense.copy_json');
  const purchaseCopyLabel = purchaseCopyStatus === 'copied'
    ? t('expense.purchase.copied')
    : purchaseCopyStatus === 'failed'
      ? t('expense.purchase.copy_failed')
      : t('expense.purchase.copy_json');
  const purchaseDismissedCount = Number(purchaseRecommendations?.dismissed_count ?? dismissedPurchaseCount) || 0;
  const dismissedExpanded = showDismissedPurchaseItems && purchaseDismissedCount > 0;
  const oldPurchaseLanguage = Boolean(purchaseRecommendations && purchaseRecommendations.output_language !== effectiveLanguage);
  const purchaseRecommendationMix = purchaseRecommendations?.recommendation_mix;
  const purchaseRandomActual = Number(purchaseRecommendationMix?.random?.actual) || 0;
  const purchaseContextualActual = Number(purchaseRecommendationMix?.contextual?.actual) || 0;

  const balanceChartCard = balanceChart || {
    id: 'balance',
    title: t('expense.balance_chart_title'),
    description: t('expense.balance_chart_description'),
    empty: true,
    message: balanceChartError || t('expense.balance_chart_unavailable'),
    height: 430,
    summary: [],
  };

  return (
    <div className="expense-sheet">
      <section className="glass-panel expense-toolbar">
        <div className="expense-toolbar-copy">
          <div className="expense-toolbar-title">
            <Wallet size={20} />
            <h2>{t('expense.title')}</h2>
          </div>
          <div className="expense-toolbar-meta">
            <span>
              <strong>{t('expense.file')}</strong>
              {viewModel.meta.fileName}
            </span>
            <span title={viewModel.meta.fullPath}>
              <strong>{t('expense.source')}</strong>
              {compactSourcePath || t('expense.file_fallback')}
            </span>
            <span>
              <strong>{t('expense.updated')}</strong>
              {viewModel.meta.updatedAt}
            </span>
            <span>
              <strong>{t('expense.sheets')}</strong>
              {viewModel.meta.sheetCount}
            </span>
          </div>
        </div>

        <div className="expense-toolbar-actions">
          <button
            type="button"
            className={`expense-copy-json-button ${copyJsonStatus === 'copied' ? 'is-copied' : ''}`.trim()}
            onClick={handleCopyJson}
            disabled={isLoading || !data?.prompt_payload}
            title={data?.prompt_payload ? t('expense.copy_json') : t('expense.copy_json_unavailable')}
          >
            <Copy size={16} />
            {copyJsonLabel}
          </button>

          <button className="expense-refresh-button" onClick={handleRefresh} disabled={isRefreshing}>
            <RefreshCw size={16} className={isRefreshing ? 'spin-animation' : ''} />
            {isRefreshing ? t('expense.refreshing') : t('expense.refresh')}
          </button>
        </div>
      </section>

      <section className="glass-panel expense-purchase-card">
        <div className="expense-purchase-head">
          <div className="expense-section-heading">
            <span className="expense-section-icon">
              <Sparkles size={16} />
            </span>
            <div>
              <h3>{t('expense.purchase.title')}</h3>
              <p>{t('expense.purchase.subtitle')}</p>
            </div>
          </div>
          <div className="expense-purchase-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={handleCopyPurchaseJson}
              disabled={!purchaseRecommendations || oldPurchaseLanguage}
            >
              <Copy size={15} />
              {purchaseCopyLabel}
            </button>
            <button
              type="button"
              className="expense-refresh-button"
              onClick={() => fetchPurchaseRecommendations({ regenerate: true })}
              disabled={!languageReady || purchaseLoading || purchaseGenerating}
            >
              <RefreshCw size={16} className={purchaseGenerating ? 'spin-animation' : ''} />
              {purchaseGenerating ? t('expense.purchase.generating') : t('expense.purchase.regenerate')}
            </button>
          </div>
        </div>

        <div className="expense-purchase-controls">
          <label>
            <span>{t('expense.purchase.recommendation_count')}</span>
            <input
              type="number"
              min={MIN_PURCHASE_RECOMMENDATION_COUNT}
              max={MAX_PURCHASE_RECOMMENDATION_COUNT}
              value={purchaseRecommendationCount}
              onChange={handlePurchaseRecommendationCountChange}
              disabled={purchaseGenerating}
            />
          </label>
          <label>
            <span>{t('common.model')}</span>
            <select
              value={selectedModel}
              onChange={handlePurchaseModelChange}
              disabled={purchaseGenerating || modelPreferenceSaving || availableModels.length === 0}
            >
              {availableModels.map((modelOption) => (
                <option key={modelOption.id} value={modelOption.id}>
                  {modelOption.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('common.reasoning')}</span>
            <select
              value={displayedReasoningEffort}
              onChange={handlePurchaseReasoningEffortChange}
              disabled={purchaseGenerating}
            >
              {reasoningOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey) || option.fallbackLabel}
                </option>
              ))}
            </select>
          </label>
          {fastModeSupported ? (
            <label className="expense-purchase-fast-mode" title={t('common.fast_mode_tooltip')}>
              <input
                type="checkbox"
                checked={fastModeEnabled}
                onChange={handlePurchaseFastModeChange}
                disabled={purchaseGenerating}
              />
              <span>{t('common.fast_mode')}</span>
            </label>
          ) : null}
        </div>

        {purchaseLoading || oldPurchaseLanguage ? (
          <div className="expense-purchase-state" role="status">{t(oldPurchaseLanguage
            ? (purchaseLoading || purchaseGenerating ? 'expense.purchase.language_updating' : 'expense.purchase.language_previous')
            : 'expense.purchase.loading')}</div>
        ) : null}

        {!purchaseLoading && purchaseError ? (
          <div className="expense-purchase-state expense-error-panel">
            {t('expense.purchase.error', { error: purchaseError })}
          </div>
        ) : null}

        {purchaseRecommendations ? (
          <div className="expense-purchase-body" lang={purchaseRecommendations.output_language}>
            <div className="expense-purchase-content">
              <div className="expense-purchase-meta">
                <span>{purchaseRecommendations.from_cache ? t('expense.purchase.cached') : t('expense.purchase.fresh')}</span>
                <span>{t('expense.purchase.generated_at', {
                  value: formatDateTime(purchaseRecommendations.generated_at, effectiveLanguage),
                })}</span>
                {purchaseRecommendations.text_model ? (
                  <span>{t('expense.purchase.text_model', { value: purchaseRecommendations.text_model })}</span>
                ) : null}
                {purchaseRecommendationMix ? (
                  <span>{t('expense.purchase.mix_summary', {
                    random: purchaseRandomActual,
                    contextual: purchaseContextualActual,
                  })}</span>
                ) : null}
                <span>{t('expense.purchase.dismissed_count', { count: purchaseDismissedCount })}</span>
                <button
                  type="button"
                  className="expense-purchase-show-dismissed"
                  aria-controls={dismissedListId}
                  aria-expanded={dismissedExpanded}
                  onClick={() => setShowDismissedPurchaseItems((current) => !current)}
                  disabled={purchaseDismissedCount <= 0}
                >
                  {dismissedExpanded
                    ? t('expense.purchase.hide_dismissed')
                    : t('expense.purchase.show_dismissed')}
                </button>
                <button
                  type="button"
                  className="expense-purchase-clear-dismissed"
                  onClick={handleClearDismissedPurchaseItems}
                  disabled={purchaseDismissedCount <= 0}
                  title={t('expense.purchase.clear_dismissed_title')}
                >
                  {t('expense.purchase.clear_dismissed')}
                </button>
              </div>
              <div id={dismissedListId} className="expense-purchase-dismissed-list" hidden={!dismissedExpanded}>
                {dismissedExpanded && dismissedPurchaseItems.map((item) => (
                  <article key={item.id || `${item.group_key}-${item.name}`} className="expense-purchase-dismissed-item">
                    <div>
                      <strong>{item.name}</strong>
                      {item.category ? <span>{item.category}</span> : null}
                    </div>
                    <button
                      type="button"
                      className="expense-purchase-dismiss-button"
                      onClick={() => handleRestoreDismissedPurchaseItem(item.id)}
                      title={t('expense.purchase.restore_dismissed')}
                      aria-label={`${t('expense.purchase.restore_dismissed')}: ${item.name}`}
                    >
                      <Undo2 size={16} aria-hidden="true" />
                    </button>
                  </article>
                ))}
              </div>
              <div className="expense-purchase-groups">
                {(purchaseRecommendations.recommendation_groups || []).map((group) => (
                  <section key={group.key} className="expense-purchase-group">
                    <h4>{group.title}</h4>
                    {group.items?.length ? (
                      <div className="expense-purchase-items">
                        {group.items.map((item) => (
                          <article key={`${group.key}-${item.name}`} className="expense-purchase-item">
                            <button
                              type="button"
                              className="expense-purchase-dismiss-button"
                              onClick={() => handleDismissPurchaseItem(group.key, item)}
                              disabled={oldPurchaseLanguage}
                              title={t('expense.purchase.dismiss')}
                              aria-label={`${t('expense.purchase.dismiss')}: ${item.name}`}
                            >
                              <X size={16} aria-hidden="true" />
                            </button>
                            <span className={`expense-purchase-mode-badge expense-purchase-mode-${getPurchaseRecommendationMode(item)}`}>
                              {getPurchaseRecommendationMode(item) === 'random'
                                ? t('expense.purchase.mode_random')
                                : t('expense.purchase.mode_contextual')}
                            </span>
                            <div className="expense-purchase-item-head">
                              <strong>{item.name}</strong>
                              {item.category ? <span>{item.category}</span> : null}
                            </div>
                            {item.estimated_price ? (
                              <p><b>{t('expense.purchase.estimated_price')}:</b> {item.estimated_price}</p>
                            ) : null}
                            {item.reason ? <p>{item.reason}</p> : null}
                            {item.evidence ? (
                              <p><b>{t('expense.purchase.evidence')}:</b> {item.evidence}</p>
                            ) : null}
                            {item.duplicate_check ? (
                              <p><b>{t('expense.purchase.duplicate_check')}:</b> {item.duplicate_check}</p>
                            ) : null}
                            {item.impulse_risk ? (
                              <p><b>{t('expense.purchase.impulse_risk')}:</b> {item.impulse_risk}</p>
                            ) : null}
                          </article>
                        ))}
                      </div>
                    ) : (
                      <p className="expense-empty-copy">{t('expense.purchase.no_items')}</p>
                    )}
                  </section>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </section>

      {isLoading ? (
        <div className="glass-panel expense-state-panel">{t('expense.loading')}</div>
      ) : null}

      {!isLoading && error ? (
        <div className="glass-panel expense-state-panel expense-error-panel">{error}</div>
      ) : null}

      {!isLoading && !error ? (
        <>
          <section className="glass-panel expense-kpi-strip">
            <div className="expense-kpi-strip-head">
              <div>
                <span className="expense-kpi-strip-eyebrow">{t('expense.snapshot_kicker')}</span>
                <h3>{t('expense.snapshot_title')}</h3>
              </div>
              <p>{t('expense.snapshot_description')}</p>
            </div>

            <div className="expense-kpi-strip-grid">
              {viewModel.kpis.map((item) => (
                <div key={item.id} className={`expense-kpi expense-kpi--${item.id}`}>
                  <span className="expense-kpi-label">{t(KPI_LABEL_KEYS[item.id])}</span>
                  <strong className="expense-kpi-value">{formatMetricValue(item, effectiveLanguage, t)}</strong>
                  <span className="expense-kpi-hint">{t(KPI_HINT_KEYS[item.id])}</span>
                </div>
              ))}
            </div>
          </section>

          <PlotChartCard
            chart={balanceChartCard}
            accent="#f59f54"
            featured
            eyebrow={t('expense.chart_eyebrow')}
            chartHeight={430}
            theme={theme}
          />

          <div className="expense-workspace">
            <div className="expense-primary-column">
              <section className="glass-panel expense-section">
                <SectionHeader
                  icon={Clock}
                  title={t('expense.recent_spending')}
                  description={t('expense.recent_spending_desc')}
                />
                {viewModel.recentSpending.length ? (
                  <div className="expense-ledger-list">
                    {viewModel.recentSpending.map((item) => (
                      <article key={`${item.date}-${item.note}-${item.incomeNote}`} className="expense-ledger-item">
                        <div className="expense-ledger-topline">
                          <strong>{item.date}</strong>
                          <div className="expense-ledger-values">
                            <span>{t('expense.period_spend', { value: formatCurrency(item.periodSpend, effectiveLanguage) })}</span>
                            <span>{t('expense.daily_average', { value: formatCurrency(item.dailyAverage, effectiveLanguage) })}</span>
                          </div>
                        </div>
                        {item.note ? <p>{t('expense.large_spend', { value: item.note })}</p> : null}
                        {item.incomeNote ? <p>{t('expense.income_note', { value: item.incomeNote })}</p> : null}
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="expense-empty-copy">{t('expense.no_recent_spending')}</p>
                )}
              </section>

              <section className="glass-panel expense-section">
                <SectionHeader
                  icon={ClipboardList}
                  title={t('expense.budget_structure')}
                  description={t('expense.budget_structure_desc')}
                />
                <div className="expense-budget-summary">
                  <MetricRow label={t('expense.monthly_required')} value={formatCurrency(viewModel.budget.monthlyRequired, effectiveLanguage)} />
                  <MetricRow label={t('expense.monthly_optional')} value={formatCurrency(viewModel.budget.monthlyOptional, effectiveLanguage)} />
                </div>
                {viewModel.budget.groups.length ? (
                  <div className="expense-budget-groups">
                    {viewModel.budget.groups.map((group) => (
                      <section key={group.name} className="expense-budget-group">
                        <div className="expense-budget-group-head">
                          <strong>{group.name}</strong>
                          <span>{formatCurrency(group.total, effectiveLanguage)} {t('expense.per_month')}</span>
                        </div>
                        <div className="expense-budget-items">
                          {group.items.map((item) => (
                            <div key={`${group.name}-${item.name}`} className="expense-budget-item">
                              <span>{item.name}</span>
                              <span>{formatCurrency(item.monthlyValue, effectiveLanguage)}</span>
                            </div>
                          ))}
                        </div>
                      </section>
                    ))}
                  </div>
                ) : (
                  <p className="expense-empty-copy">{t('expense.no_budget')}</p>
                )}
              </section>
            </div>

            <aside className="expense-secondary-column">
              {viewModel.forecast.monthCount > 0 ? (
                <section className="glass-panel expense-section">
                  <SectionHeader
                    icon={CalendarRange}
                    title={t('expense.forecast_title')}
                    description={t('expense.forecast_desc')}
                  />
                  <div className="expense-forecast-summary">
                    <MetricRow
                      label={t('expense.forecast_range')}
                      value={`${viewModel.forecast.startDate} - ${viewModel.forecast.endDate}`}
                      hint={t('expense.forecast_range_hint', {
                        count: formatNumber(viewModel.forecast.monthCount, effectiveLanguage, 0),
                      })}
                    />
                    <MetricRow
                      label={t('expense.forecast_fixed_income')}
                      value={formatCurrency(viewModel.forecast.monthlyFixedIncome, effectiveLanguage)}
                      hint={t('expense.forecast_fixed_income_hint')}
                    />
                    <MetricRow
                      label={t('expense.forecast_extra_income')}
                      value={formatCurrency(viewModel.forecast.monthlyExtraIncome, effectiveLanguage)}
                    />
                    <MetricRow
                      label={t('expense.forecast_total_income')}
                      value={formatCurrency(viewModel.forecast.monthlyTotalIncome, effectiveLanguage)}
                    />
                    <MetricRow
                      label={t('expense.forecast_planned_spend')}
                      value={formatCurrency(viewModel.forecast.monthlyPlannedSpend, effectiveLanguage)}
                    />
                    <MetricRow
                      label={t('expense.forecast_net_cash_flow')}
                      value={formatCurrency(viewModel.forecast.monthlyNetCashFlow, effectiveLanguage)}
                    />
                    <MetricRow
                      label={t('expense.forecast_projected_balance')}
                      value={formatCurrency(viewModel.forecast.latestProjectedBalance, effectiveLanguage)}
                    />
                  </div>
                </section>
              ) : null}

              <section className="glass-panel expense-section">
                <SectionHeader
                  icon={Coins}
                  title={t('expense.high_value_assets')}
                  description={t('expense.high_value_assets_desc')}
                />
                {viewModel.assets.items.length ? (
                  <div className="expense-asset-list">
                    {viewModel.assets.items.map((item) => (
                      <div key={item.name} className="expense-asset-item">
                        <div>
                          <strong>{item.name}</strong>
                          <p>{t('expense.quantity_price', {
                            quantity: formatNumber(item.quantity, effectiveLanguage, 0),
                            price: formatCurrency(item.unitPrice, effectiveLanguage),
                          })}</p>
                        </div>
                        <span>{formatCurrency(item.totalPrice, effectiveLanguage)}</span>
                      </div>
                    ))}
                    <div className="expense-asset-total">
                      <span>{t('expense.total')}</span>
                      <strong>{formatCurrency(viewModel.assets.totalValue, effectiveLanguage)}</strong>
                    </div>
                  </div>
                ) : (
                  <p className="expense-empty-copy">{t('expense.no_assets')}</p>
                )}
              </section>

              <section className="glass-panel expense-section">
                <SectionHeader
                  icon={HandCoins}
                  title={t('expense.social')}
                  description={t('expense.social_desc')}
                />
                {viewModel.socialEvents.items.length ? (
                  <div className="expense-social-list">
                    {viewModel.socialEvents.items.map((item) => (
                      <div key={`${item.date}-${item.title}`} className="expense-social-item">
                        <div>
                          <strong>{item.title}</strong>
                          <p>{item.date || t('expense.no_date')}</p>
                        </div>
                        <span>{formatCurrency(item.amount, effectiveLanguage)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="expense-empty-copy">{t('expense.no_social')}</p>
                )}
              </section>

              <section className="glass-panel expense-section">
                <SectionHeader
                  icon={BarChart3}
                  title={t('expense.tips')}
                  description={t('expense.tips_desc')}
                />
                {(data?.suggestions || []).length ? (
                  <ul className="expense-suggestion-list">
                    {data.suggestions.map((item, idx) => (
                      <li key={idx}>{localizeExpenseSuggestion(item, effectiveLanguage)}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="expense-empty-copy">{t('expense.no_tips')}</p>
                )}
              </section>
            </aside>
          </div>

          <section className="glass-panel expense-section">
            <SectionHeader
              icon={TableProperties}
              title={t('expense.raw_sheets')}
              description={t('expense.raw_sheets_desc')}
            />
            <div className="expense-tab-list" role="tablist" aria-label={t('expense.raw_sheets_aria')}>
              {viewModel.rawSheets.map((sheet) => {
                const isActive = sheet.name === selectedRawSheet?.name;
                return (
                  <button
                    key={sheet.name}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-controls={`expense-raw-sheet-${sheet.name}`}
                    id={`expense-raw-tab-${sheet.name}`}
                    className={`expense-tab-button ${isActive ? 'is-active' : ''}`}
                    onClick={() => setActiveRawSheet(sheet.name)}
                  >
                    {sheet.name}
                  </button>
                );
              })}
            </div>
            {selectedRawSheet ? <SheetTable sheet={selectedRawSheet} t={t} /> : null}
          </section>
        </>
      ) : null}
    </div>
  );
}
