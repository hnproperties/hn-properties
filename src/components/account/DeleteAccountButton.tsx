'use client';

import { useState } from 'react';

/** Two taps, never one: the second spells out that it cannot be undone. */
export default function DeleteAccountButton({ email }: { email: string }) {
  const [step, setStep] = useState<'ask' | 'sure' | 'busy' | 'done'>('ask');
  const [error, setError] = useState('');

  async function remove() {
    setStep('busy');
    setError('');
    try {
      const response = await fetch('/api/account/delete', { method: 'POST' });
      if (!response.ok) throw new Error();
      navigator.serviceWorker?.controller?.postMessage('clear-cache');
      setStep('done');
    } catch {
      setError('Your account could not be deleted just now. Please try again, or call us.');
      setStep('sure');
    }
  }

  if (step === 'done') return <p className="font-semibold">Your account has been deleted.</p>;

  const danger = 'btn border border-[var(--danger)]/25 bg-[#fdeaec] text-[var(--danger)] disabled:opacity-60';

  return (
    <div>
      <p>
        Signed in as <strong>{email}</strong>
      </p>
      {step === 'ask' ? (
        <button type="button" className={`${danger} mt-3`} onClick={() => setStep('sure')}>
          Delete my account
        </button>
      ) : (
        <div className="mt-3">
          <p>This cannot be undone.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={danger} disabled={step === 'busy'} onClick={remove}>
              {step === 'busy' ? 'Deleting…' : 'Yes, delete it'}
            </button>
            <button type="button" className="btn btn-ghost" disabled={step === 'busy'} onClick={() => setStep('ask')}>
              Keep my account
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-3 text-sm text-[var(--danger)]">{error}</p>}
    </div>
  );
}
