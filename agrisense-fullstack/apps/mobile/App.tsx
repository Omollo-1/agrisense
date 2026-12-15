import { ActivityIndicator, Text, View } from "react-native";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Alert, Button, Screen } from "@agrisense/ui-mobile";
import { colors } from "@agrisense/shared";
import { API_URL, createServices, type Services } from "./src/api";
import { AuthProvider, useAuth } from "./src/auth/AuthContext";
import type { RootStackParams } from "./src/navigation";
import { DashboardScreen } from "./src/screens/DashboardScreen";
import { RegisterScreen } from "./src/screens/RegisterScreen";
import { SignInScreen } from "./src/screens/SignInScreen";
import { VerifyEmailScreen } from "./src/screens/VerifyEmailScreen";

const Stack = createNativeStackNavigator<RootStackParams>();
const defaultServices = createServices({ baseUrl: API_URL });

function Routes() {
  const { status, retry } = useAuth();

  if (status === "loading") {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg }} accessible accessibilityLabel="Checking your session">
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={{ marginTop: 12, color: colors.textMuted }}>Checking your session…</Text>
      </View>
    );
  }
  if (status === "unreachable") {
    return (
      <Screen scroll={false}>
        <Alert>We could not reach the server to check your session.</Alert>
        <Button title="Try again" onPress={retry} />
      </Screen>
    );
  }

  // The protected screen only exists in the navigator while signed in. Signing out removes it, so there is no way "back" to it.
  return (
    <Stack.Navigator screenOptions={{ headerShown: false, animation: "fade" }}>
      {status === "authenticated" ? (
        <Stack.Screen name="Dashboard" component={DashboardScreen} />
      ) : (
        <>
          <Stack.Screen name="SignIn" component={SignInScreen} />
          <Stack.Screen name="Register" component={RegisterScreen} />
          <Stack.Screen name="VerifyEmail" component={VerifyEmailScreen} />
        </>
      )}
    </Stack.Navigator>
  );
}

export default function App({ services = defaultServices }: { services?: Services }) {
  return (
    <SafeAreaProvider>
      <AuthProvider services={services}>
        <NavigationContainer>
          <Routes />
        </NavigationContainer>
      </AuthProvider>
      <StatusBar style="auto" />
    </SafeAreaProvider>
  );
}
