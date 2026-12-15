// Test-only stand-in for @react-navigation/native-stack (which needs native views).
// It uses the REAL react-navigation core + StackRouter, so conditional screens, navigate() and
// "screen removed on sign-out" behave as in the app; only the native transition container is swapped for a <View>.
import { createNavigatorFactory, StackRouter, useNavigationBuilder } from "@react-navigation/native";
import { View } from "react-native";

function Navigator({ children, screenOptions, initialRouteName, id }: any) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, { children, screenOptions, initialRouteName, id });
  const route = state.routes[state.index]!;
  return <NavigationContent><View style={{ flex: 1 }}>{descriptors[route.key]!.render()}</View></NavigationContent>;
}

export const createNativeStackNavigator = createNavigatorFactory(Navigator as any);
