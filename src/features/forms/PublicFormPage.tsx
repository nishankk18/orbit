/** /f/:token — a form anyone with the link can fill in, signed in or not. */
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useParams } from 'react-router-dom';

import { fetchPublicForm, submitForm } from '../../data/forms';
import { Button } from '../../ui/Button';
import { Splash } from '../auth/guards';
import { FormView } from './FormView';

function Shell({ brand, children }: { brand?: { name: string; color: string | null; logo: string | null }; children: React.ReactNode }) {
  return (
    <div className="flex min-h-full flex-col items-center bg-sidebar px-4 py-8 sm:py-12">
      <div className="w-full max-w-xl">
        {brand && (
          <div className="mb-4 flex items-center gap-2.5">
            {brand.logo ? (
              <img src={brand.logo} alt="" className="size-7 rounded-lg object-cover" />
            ) : (
              <span className="flex size-7 items-center justify-center rounded-lg text-[13px] font-semibold text-white" style={{ background: brand.color ?? 'var(--accent)' }} aria-hidden>
                {brand.name.charAt(0).toUpperCase()}
              </span>
            )}
            <span className="text-[13px] font-medium text-ink-2">{brand.name}</span>
          </div>
        )}
        <div className="rounded-2xl border border-line bg-panel p-5 shadow-card sm:p-7">{children}</div>
        <p className="mt-4 text-center text-xs text-ink-4">
          Powered by{' '}
          <a href="/" className="font-medium text-ink-3 hover:underline">
            Orbit
          </a>
        </p>
      </div>
    </div>
  );
}

export default function PublicFormPage() {
  const { token = '' } = useParams();
  const form = useQuery({ queryKey: ['public-form', token], queryFn: () => fetchPublicForm(token), retry: 1, staleTime: Infinity });
  const f = form.data;

  useEffect(() => {
    if (f) document.title = `${f.name} · ${f.workspace_name}`;
  }, [f]);

  if (form.isLoading) return <Splash />;
  if (form.isError) {
    return (
      <Shell>
        <h1 className="text-lg font-semibold tracking-tight">This form could not load</h1>
        <p className="mt-1 text-[13px] text-ink-3">Check your connection and try again.</p>
        <Button className="mt-4" onClick={() => void form.refetch()}>
          Try again
        </Button>
      </Shell>
    );
  }
  if (!f) {
    return (
      <Shell>
        <h1 className="text-lg font-semibold tracking-tight">This form is not available</h1>
        <p className="mt-1 text-[13px] text-ink-3">It may have been turned off, or the link is mistyped. Ask whoever shared it for a new link.</p>
      </Shell>
    );
  }

  return (
    <Shell brand={{ name: f.workspace_name, color: f.workspace_color, logo: f.workspace_logo }}>
      <FormView name={f.name} description={f.description} questions={f.questions} onSubmit={(values, honeypot) => submitForm(token, values, honeypot)} />
    </Shell>
  );
}
