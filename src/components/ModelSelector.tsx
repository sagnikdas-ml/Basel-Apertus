import { useEffect, useState } from 'react';
import type { ModelChoice } from '../lib/realtime';
type Option = { value: ModelChoice; label: string; name: string };
export function ModelSelector({ current, onApply }: { current: ModelChoice; onApply: (choice: ModelChoice) => void }) {
  const [options, setOptions] = useState<Option[]>([]), [choice, setChoice] = useState(current), [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/models', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) }).then(async response => {
      if (!response.ok) throw new Error('Could not load the configured models.');
      setOptions((await response.json()).models);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, []);
  return <form className="reception-form" onSubmit={event => { event.preventDefault(); onApply(choice); }}>
    <p>Compare Apertus models on the same connection. Your conversation and verification progress are kept.</p>
    <label htmlFor="test-model">Apertus model</label>
    <select id="test-model" value={choice} onChange={event => setChoice(event.target.value as ModelChoice)} disabled={!options.length}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
    {choice === '70b' && <p className="small-note">70B may take longer to respond. This selection lasts for this page session.</p>}
    {error && <p className="reception-error" role="alert">{error}</p>}
    <button className="reception-primary" type="submit" disabled={!options.length}>Use selected model</button>
  </form>;
}
