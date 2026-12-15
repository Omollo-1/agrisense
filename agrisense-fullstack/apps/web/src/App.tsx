import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "@agrisense/ui-web";
import { Link } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import { ProtectedRoute, PublicOnlyRoute } from "./auth/ProtectedRoute";
import type { Services } from "./api";
import { DashboardPage } from "./pages/DashboardPage";
import { RegisterPage } from "./pages/RegisterPage";
import { SignInPage } from "./pages/SignInPage";

export function App({ services }: { services: Services }) {
  return (
    <AuthProvider services={services}>
      <Routes>
        <Route element={<PublicOnlyRoute />}>
          <Route path="/signin" element={<SignInPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>
        <Route element={<ProtectedRoute />}>
          <Route path="/dashboard" element={<DashboardPage />} />
        </Route>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route
          path="*"
          element={
            <Layout narrow>
              <h1>Page not found</h1>
              <p>
                <Link to="/dashboard">Go to the dashboard</Link>
              </p>
            </Layout>
          }
        />
      </Routes>
    </AuthProvider>
  );
}
