import { useEffect, useState } from 'react';
import type { ModelChoice } from '../lib/realtime';
type Option = { value: ModelChoice; label: string; name: string };
export function ModelSelector({ current, onApply }: { current: ModelChoice; onApply: (choice: ModelChoice) => void }) {
  const [options, setOptions] = useState<Option[]>([]), [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/models', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) }).then(async response => {
      if (!response.ok) throw new Error('Could not load models.');
      setOptions((await response.json()).models);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, []);
  return <div className="model-select" title={error || 'Apertus model'}>
    <label htmlFor="apertus-model" className="sr-only">Apertus model</label>
    <select id="apertus-model" aria-label="Apertus model" value={current} onChange={event => onApply(event.target.value as ModelChoice)} disabled={!options.length}>
      {!options.length && <option value={current}>{current === '70b' ? 'Apertus 70B' : 'Apertus 8B'}</option>}
      {options.map(option => <option key={option.value} value={option.value}>{option.value === '70b' ? 'Apertus 70B' : /8b/i.test(option.name) ? 'Apertus 8B' : 'Default model'}</option>)}
    </select>
  </div>;
}
