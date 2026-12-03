import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Toaster } from 'sonner';

import { queryClient } from './data/queryClient';
import { startAuth } from './data/session';
import { RequireSession, RootRedirect } from './features/auth/guards';
import { AppStatus } from './features/shell/AppStatus';
import { applyTheme, useUi } from './stores/ui';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { TooltipProvider } from './ui/Tooltip';

const SignIn = lazy(() => import('./features/auth/SignIn'));
const ResetPassword = lazy(() => import('./features/auth/ResetPassword'));
const Invite = lazy(() => import('./features/auth/Invite'));
const PublicForm = lazy(() => import('./features/forms/PublicFormPage'));
const PublicShare = lazy(() => import('./features/portal/PublicShare'));
const Onboarding = lazy(() => import('./features/auth/Onboarding'));
const AppShell = lazy(() => import('./features/shell/AppShell'));
const Home = lazy(() => import('./features/home/Home'));
const Inbox = lazy(() => import('./features/inbox/Inbox'));
const NodePage = lazy(() => import('./features/views/NodePage'));
const TaskPage = lazy(() => import('./features/task/TaskPage'));
const Trash = lazy(() => import('./features/trash/Trash'));
const Settings = lazy(() => import('./features/settings/Settings'));
const Timesheet = lazy(() => import('./features/time/Timesheet'));
const NotFound = lazy(() => import('./features/shell/NotFound'));
const Pricing = lazy(() => import('./features/marketing/Pricing'));
const Terms = lazy(() => import('./features/marketing/Terms'));
const Privacy = lazy(() => import('./features/marketing/Privacy'));
const Security = lazy(() => import('./features/marketing/Security'));
const Changelog = lazy(() => import('./features/marketing/Changelog'));

startAuth();

/** A crash (or a failed chunk) on any page shows a recovery screen; navigating away clears it. */
function RouteBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  return <ErrorBoundary resetKey={location.pathname}>{children}</ErrorBoundary>;
}

function Fallback() {
  return <div className="h-full" aria-busy="true" />;
}

export default function App() {
  const theme = useUi((s) => s.theme);
  useEffect(() => applyTheme(theme), [theme]);

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={400} skipDelayDuration={150}>
        <BrowserRouter>
          <RouteBoundary>
          <Suspense fallback={<Fallback />}>
            <Routes>
              <Route path="/" element={<RootRedirect />} />
              <Route path="/signin" element={<SignIn />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/pricing" element={<Pricing />} />
              <Route path="/terms" element={<Terms />} />
              <Route path="/privacy" element={<Privacy />} />
              <Route path="/security" element={<Security />} />
              <Route path="/changelog" element={<Changelog />} />
              <Route path="/invite/:token" element={<Invite />} />
              <Route path="/f/:token" element={<PublicForm />} />
              <Route path="/s/:token" element={<PublicShare />} />
              <Route
                path="/onboarding"
                element={
                  <RequireSession>
                    <Onboarding />
                  </RequireSession>
                }
              />
              <Route
                path="/w/:slug"
                element={
                  <RequireSession>
                    <AppShell />
                  </RequireSession>
                }
              >
                <Route index element={<Navigate to="home" replace />} />
                <Route path="home" element={<Home />} />
                <Route path="inbox" element={<Inbox />} />
                <Route path="everything/:viewId?" element={<NodePage />} />
                <Route path="n/:nodeId/:viewId?" element={<NodePage />} />
                <Route path="t/:taskRef" element={<TaskPage />} />
                <Route path="trash" element={<Trash />} />
                <Route path="timesheet" element={<Timesheet />} />
                <Route path="settings/:section?" element={<Settings />} />
                <Route path="*" element={<NotFound />} />
              </Route>
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
          </RouteBoundary>
        </BrowserRouter>
        <AppStatus />
        <Toaster position="bottom-left" richColors closeButton theme={theme === 'system' ? 'system' : theme} toastOptions={{ className: 'text-[13px]' }} />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
