import { Navigate, Routes, Route, useLocation } from "react-router-dom";
import { trackPageview } from "./analytics";
import { TripProvider } from "./context/TripContext";
import { UserProvider } from "./context/UserContext";
import { TripSettingsProvider } from "./context/TripSettingsContext";
import { ExpensesProvider } from "./context/ExpensesContext";
import { PaymentsProvider } from "./context/PaymentsContext";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { ThemeProvider, CssBaseline } from "@mui/material";
import { makeTheme } from "./theme";

import AuthGate from "./components/AuthGate";
import Layout from "./components/Layout";
import { PageFallback } from "./components/PageSkeletons";

// Each page is its own chunk, so e.g. the charting library is only downloaded
// for the Summary page.
const Summary = lazy(() => import("./pages/Summary"));
const ExpenseForm = lazy(() => import("./pages/ExpenseForm"));
const Settings = lazy(() => import("./pages/Settings"));
const AllExpenses = lazy(() => import("./pages/AllExpenses"));
const TripSettingsPage = lazy(() => import("./pages/TripSettings"));
const SettleUpPage = lazy(() => import("./pages/SettleUp"));
const SplitsPage = lazy(() => import("./pages/Splits"));
const ReceiptSplitPage = lazy(() => import("./pages/ReceiptSplit"));

function PageviewTracker() {
  const location = useLocation();
  useEffect(() => { trackPageview(location.pathname); }, [location.pathname]);
  return null;
}

function getInitialMode(): "light" | "dark" {
  const saved = localStorage.getItem("themeMode");
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default function App() {
  const [mode, setMode] = useState<"light" | "dark">(getInitialMode);
  useEffect(() => { localStorage.setItem("themeMode", mode); }, [mode]);
  const theme = useMemo(() => makeTheme(mode), [mode]);

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <AuthGate>
        {({ signOut, user }) => (
          <TripProvider>
            <UserProvider>
              <TripSettingsProvider>
                <ExpensesProvider>
                  <PaymentsProvider>
                    <PageviewTracker />
                    <Layout user={user} onLogout={signOut}
                      mode={mode} onToggleMode={() => setMode((m) => m === "dark" ? "light" : "dark")}>
                      <Suspense fallback={<PageFallback />}>
                      <Routes>
                        <Route path="/" element={<Summary />} />
                        <Route path="/expenses" element={<ExpenseForm />} />
                        <Route path="/expenses/all" element={<AllExpenses />} />
                        <Route path="/trip-settings" element={<TripSettingsPage />} />
                        <Route path="/settle-up" element={<SettleUpPage />} />
                        <Route path="/settings" element={<Settings />} />
                        <Route path="/splits" element={<SplitsPage />} />
                        <Route path="/splits/new" element={<ReceiptSplitPage />} />
                        <Route path="/splits/:splitId" element={<ReceiptSplitPage />} />
                        <Route path="*" element={<Navigate to="/" replace />} />
                      </Routes>
                      </Suspense>
                    </Layout>
                  </PaymentsProvider>
                </ExpensesProvider>
              </TripSettingsProvider>
            </UserProvider>
          </TripProvider>
        )}
      </AuthGate>
    </ThemeProvider>
  );
}