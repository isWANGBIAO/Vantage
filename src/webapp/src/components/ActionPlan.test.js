import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const actionPlanSource = readFileSync(new URL('./ActionPlan.jsx', import.meta.url), 'utf8');
const appCssSource = readFileSync(new URL('../App.css', import.meta.url), 'utf8');

test('ActionPlan refreshes chat context base after a new plan is generated', () => {
  assert.ok(actionPlanSource.includes("fetchBackendJson('/api/v1/chat/context'"));
  assert.ok(actionPlanSource.includes('CHAT_CONTEXT_BASE_UPDATED_EVENT'));
});

test('ActionPlan exposes copy controls for both round prompts and replies', () => {
  assert.ok(actionPlanSource.includes("t('action_plan.copy.prompt')"));
  assert.ok(actionPlanSource.includes("t('action_plan.copy.reply')"));
  assert.ok(actionPlanSource.includes("t('action_plan.copy.full_input')"));
  assert.ok(actionPlanSource.includes('navigator.clipboard.writeText'));
  assert.ok(actionPlanSource.includes('writeTextWithFallback'));
  assert.ok(actionPlanSource.includes('systemPrompt'));
  assert.ok(actionPlanSource.includes('analysisReplyReady'));
  assert.ok(actionPlanSource.includes('planReplyReady'));
});

test('ActionPlan keeps streamed reply refs in sync for copy readiness', () => {
  assert.ok(actionPlanSource.includes('analysisContentRef.current = nextContent'));
  assert.ok(actionPlanSource.includes('planContentRef.current = nextContent'));
});

test('ActionPlan appends streamed system and prompt chunks instead of overwriting them', () => {
  assert.ok(actionPlanSource.includes('setSystemPrompt((prev) => prev + sectionedLog.content)'));
  assert.ok(actionPlanSource.includes('setAnalysisPrompt((prev) => prev + sectionedLog.content)'));
  assert.ok(actionPlanSource.includes('setPlanPrompt((prev) => prev + sectionedLog.content)'));
});

test('ActionPlan loads structured analysis and plan bodies from the backend response', () => {
  assert.ok(actionPlanSource.includes('data.analysis?.body'));
  assert.ok(actionPlanSource.includes('data.plan?.body'));
  assert.ok(actionPlanSource.includes('data.meta?.input'));
  assert.ok(actionPlanSource.includes('setSystemPrompt(savedInput.system_prompt'));
  assert.ok(actionPlanSource.includes('setAnalysisPrompt(savedInput.analysis_prompt'));
  assert.ok(actionPlanSource.includes('setPlanPrompt(savedInput.plan_prompt'));
});

test('ActionPlan renders per-round first token, generated time, duration, token, and speed stats', () => {
  assert.ok(actionPlanSource.includes("getActionPlanRoundStats(stats, 'analysis')"));
  assert.ok(actionPlanSource.includes("getActionPlanRoundStats(stats, 'plan')"));
  assert.ok(actionPlanSource.includes("t('common.first_token'"));
  assert.ok(actionPlanSource.includes("t('common.generated_at'"));
  assert.ok(actionPlanSource.includes('formatGeneratedAtChipValue(stats.completed_at, effectiveLanguage)'));
  assert.ok(actionPlanSource.includes("t('common.tokens_detail'"));
  assert.ok(actionPlanSource.includes('formatActionPlanTokenBreakdown'));
  assert.equal(actionPlanSource.includes("t('common.history'"), false);
  assert.equal(actionPlanSource.includes('historical_total_tokens'), false);
});

test('ActionPlan separates incomplete streams from unavailable usage notices', () => {
  assert.ok(actionPlanSource.includes('getActionPlanRoundNotice'));
  assert.ok(actionPlanSource.includes("t('action_plan.render.incomplete')"));
  assert.ok(actionPlanSource.includes("t('action_plan.render.usage_unavailable')"));
  assert.ok(actionPlanSource.includes('action-plan-warning'));
  assert.ok(actionPlanSource.includes('action-plan-info'));
  assert.ok(appCssSource.includes('.action-plan-info'));
});

test('ActionPlan warns when prompt size exceeds the proxy context limit', () => {
  assert.ok(actionPlanSource.includes('getActionPlanPromptContextWarning'));
  assert.ok(actionPlanSource.includes('action-plan-context-warning'));
  assert.ok(actionPlanSource.includes("t('action_plan.context_limit.title')"));
  assert.ok(actionPlanSource.includes("'action_plan.context_limit.message'"));
  assert.ok(actionPlanSource.includes("'action_plan.context_limit.estimated_message'"));
});

test('ActionPlan no longer depends on delimiter parsing or thinking-as-reply fallback', () => {
  assert.equal(actionPlanSource.includes('splitActionPlanContent'), false);
  assert.equal(actionPlanSource.includes('coalesceActionPlanReplyContent'), false);
});

test('ActionPlan keeps thinking blocks collapsed until the user expands them', () => {
  assert.ok(actionPlanSource.includes('<details className="thinking-block">'));
  assert.ok(actionPlanSource.includes('<summary className="thinking-header">'));
  assert.equal(actionPlanSource.includes('<details className="thinking-block" open>'), false);
});

test('ActionPlan annotates each reasoning block title with that round duration', () => {
  assert.ok(actionPlanSource.includes('formatThinkingTitleWithDuration'));
  assert.ok(actionPlanSource.includes('analysisRoundStats?.duration'));
  assert.ok(actionPlanSource.includes('analysisRoundStats?.completion_reasoning_tokens'));
  assert.ok(actionPlanSource.includes('planRoundStats?.duration'));
  assert.ok(actionPlanSource.includes('planRoundStats?.completion_reasoning_tokens'));
});

test('ActionPlan shows actual execution metadata and flags fallback runs', () => {
  assert.ok(actionPlanSource.includes('formatPoweredByLabel(stats)'));
  assert.ok(actionPlanSource.includes('isFallbackExecution(stats, selectedModelRef)'));
  assert.ok(actionPlanSource.includes('action-plan-fallback-warning'));
  assert.ok(actionPlanSource.includes("t('action_plan.execution.fallback_label'"));
});

test('ActionPlan uses provider-aware model options before falling back to legacy models', () => {
  assert.ok(actionPlanSource.includes('resolvePreferredModelOption(modelList)'));
  assert.ok(actionPlanSource.includes('buildModelOptionsFromCatalog(data)'));
  assert.ok(!actionPlanSource.includes('preferred_llm_model_ref'));
  assert.ok(actionPlanSource.includes('provider_route'));
  assert.ok(actionPlanSource.includes("vantage:llm-models-updated"));
});

test('ActionPlan uses model-aware reasoning options and payload mapping', () => {
  // Levels come from the backend contract, which is derived from the provider
  // configuration, so a configured level needs no frontend change.
  assert.ok(actionPlanSource.includes('getReasoningOptionsForModelContract('));
  assert.ok(actionPlanSource.includes('normalizeReasoningEffortForModelContract('));
  assert.ok(actionPlanSource.includes('reasoningOptions.map((option)'));
  assert.equal(actionPlanSource.includes('ACTION_PLAN_REASONING_OPTIONS.map((option)'), false);
  // The model option is always passed alongside the contract so the two stay
  // in sync, and the contract helper receives the tier list and aliases.
  assert.ok(actionPlanSource.includes('selectedModelOption?.reasoning_tiers'));
  assert.ok(actionPlanSource.includes('selectedModelOption?.reasoning_aliases'));
});

test('ActionPlan exposes fast mode only through service tier payload for supported proxy models', () => {
  assert.ok(actionPlanSource.includes('loadStoredFastModeEnabled'));
  assert.ok(actionPlanSource.includes('saveFastModeEnabled'));
  assert.ok(actionPlanSource.includes('isFastModeSupportedForModel'));
  assert.ok(actionPlanSource.includes('fastModeEnabled'));
  assert.ok(actionPlanSource.includes("t('common.fast_mode')"));
  assert.ok(actionPlanSource.includes('service_tier'));
});

test('ActionPlan shows live elapsed time while generation is active', () => {
  assert.ok(actionPlanSource.includes('computeDisplayedDurationSeconds'));
  assert.ok(actionPlanSource.includes('const [liveDurationNowMs, setLiveDurationNowMs] = useState(() => Date.now())'));
  assert.equal(actionPlanSource.includes('Time {(stats.total_duration || 0).toFixed(1)}s'), false);
});

test('ActionPlan only submits manual jobs and leaves scheduling to the backend', () => {
  assert.ok(actionPlanSource.includes('loadSettingsState'));
  assert.ok(actionPlanSource.includes('createActionPlanJobMonitor'));
  assert.ok(actionPlanSource.includes('jobMonitorRef.current.submit('));
  assert.equal(actionPlanSource.includes('actionPlanAutoGenerate'), false);
  assert.equal(actionPlanSource.includes('shouldAutogenerateActionPlan'), false);
  assert.equal(actionPlanSource.includes('source_revision'), false);
  assert.equal(actionPlanSource.includes('createActionPlanRevisionChecker'), false);
  assert.equal(actionPlanSource.includes("fetchBackend('/api/action_plan'"), false);
});

test('switching display language relocalizes status without remounting the job monitor or clearing saved bodies', () => {
  const observer = actionPlanSource.match(/const monitor = createActionPlanJobMonitor\([\s\S]*?\}, \[(.*?)\]\);/);
  assert.ok(observer);
  assert.doesNotMatch(observer[1], /\beffectiveLanguage\b|\bt\b/);
  assert.match(observer[0], /onLanguageRefresh: handleLanguageRefresh/);
  assert.ok(actionPlanSource.includes('data.meta?.output_language'));
  assert.ok(actionPlanSource.includes('getActionPlanLanguageRefreshPhase(languageRefresh, effectiveLanguage)'));
  assert.ok(actionPlanSource.includes('action_plan.language_refresh.${languageRefreshPhase}'));
  assert.ok(actionPlanSource.includes('applyLoadedActionPlan(committedPlanRef.current)'));
});

test('ActionPlan explicitly cancels only from Stop and unmount only stops observation', () => {
  assert.ok(actionPlanSource.includes('await jobMonitorRef.current.cancelActive()'));
  assert.ok(actionPlanSource.includes('monitor.stop()'));
  assert.equal(actionPlanSource.match(/cancelActive\(\)/g)?.length, 1);
});

test('ActionPlan requires complete successful job results before enabling replies', () => {
  assert.ok(actionPlanSource.includes('getCompletedActionPlanJobResult(job)'));
  assert.equal(actionPlanSource.includes('setAnalysisReplyReady(Boolean(analysisContentRef.current.trim()))'), false);
  assert.equal(actionPlanSource.includes('setPlanReplyReady(Boolean(planContentRef.current.trim()))'), false);
  assert.ok(actionPlanSource.includes('if (newJob && active && !background && !keepCommittedPlan)'));
  assert.ok(actionPlanSource.includes('if (isBackgroundActionPlanJob(job)) return;'));
});

test('ActionPlan supports stacked reading mode without card-level scrolling', () => {
  assert.ok(actionPlanSource.includes("layoutMode = 'split'"));
  assert.ok(actionPlanSource.includes("'action-plan-stack'"));
  assert.ok(actionPlanSource.includes("overflowY: layoutMode === 'stacked' ? 'visible' : 'auto'"));
});

test('ActionPlan recovers the committed today view after process-local job history disappears', () => {
  assert.ok(actionPlanSource.includes('onMissingJob: async (job) =>'));
  assert.ok(actionPlanSource.includes('applyLoadedActionPlan(saved)'));
  assert.ok(actionPlanSource.includes('displayedJobIdRef.current !== job.id || isGeneratingRef.current'));
});
