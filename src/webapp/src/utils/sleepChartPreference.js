export const SLEEP_CHART_MODES = ['total', 'segments', 'monthly', 'rolling'];
export const DEFAULT_SLEEP_CHART_MODE = 'segments';

// Rendering is optimistic; settings.json is still the only durable source.
// Serialize writes and coalesce intermediate clicks while one is in flight.
export function createSleepChartPreference({ loadMode, saveMode, onState }) {
  let mode = DEFAULT_SLEEP_CHART_MODE;
  let read = null;
  let saving = false;
  let failure = null;
  let selected = false;
  let disposed = false;

  const publish = () => {
    if (disposed) return;
    onState({
      mode,
      phase: saving ? 'saving' : read ? 'loading' : failure ? 'unsaved' : 'saved',
      failure,
    });
  };

  async function load() {
    if (disposed || selected || read) return;
    const current = new AbortController();
    read = current;
    failure = null;
    publish();
    try {
      const saved = await loadMode({ signal: current.signal });
      if (read !== current) return;
      if (!SLEEP_CHART_MODES.includes(saved)) throw new TypeError('Invalid sleep chart setting');
      mode = saved;
    } catch {
      if (read === current) failure = 'load';
    } finally {
      if (read === current) {
        read = null;
        publish();
      }
    }
  }

  async function saveLatest() {
    if (disposed || saving) return;
    const requested = mode;
    saving = true;
    failure = null;
    publish();
    try {
      const saved = await saveMode(requested);
      if (saved !== requested) throw new TypeError('Sleep chart setting was not confirmed');
    } catch {
      if (mode === requested) failure = 'save';
    } finally {
      saving = false;
      if (mode !== requested && !disposed) void saveLatest();
      else publish();
    }
  }

  function select(nextMode) {
    if (disposed || !SLEEP_CHART_MODES.includes(nextMode)
      || (nextMode === mode && (selected || (!read && !failure)))) return;
    const previousRead = read;
    read = null;
    previousRead?.abort();
    selected = true;
    mode = nextMode;
    failure = null;
    if (saving) publish();
    else void saveLatest();
  }

  function retrySave() {
    if (failure === 'save') void saveLatest();
  }

  function dispose() {
    disposed = true;
    const previousRead = read;
    read = null;
    previousRead?.abort();
  }

  return { load, select, retrySave, dispose };
}
