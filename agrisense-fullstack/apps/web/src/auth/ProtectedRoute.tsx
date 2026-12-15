import { Alert, Button, Layout, Spinner } from "@agrisense/ui-web";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";

/** Wraps routes that need a signed-in user; everyone else is redirected to Sign In (and returned afterwards). */
export function ProtectedRoute() {
  const { status, retry } = useAuth();
  const location = useLocation();

  if (status === "loading") {
    return (
      <Layout>
        <p>
          <Spinner label="Checking your session" /> Checking your session…
        </p>
      </Layout>
    );
  }
  if (status === "unreachable") {
    return (
      <Layout>
        <Alert>We could not reach the server to check your session.</Alert>
        <Button onClick={retry}>Try again</Button>
      </Layout>
    );
  }
  if (status === "anonymous") return <Navigate to="/signin" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

/** The opposite: Sign In / Register are pointless for someone already signed in. */
export function PublicOnlyRoute() {
  const { status } = useAuth();
  if (status === "authenticated") return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}
