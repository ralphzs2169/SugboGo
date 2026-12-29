import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";

import {
  defaultStackScreenOptions,
  slideFromRight,
} from "@/shared/navigation/stackOptions";

export default function BusinessLayout() {
  return (
    <>
      <StatusBar style="dark" />

      <Stack
        screenOptions={{
          ...defaultStackScreenOptions,
          ...slideFromRight,
        }}
      >
        <Stack.Screen
          name="index"
          options={{
            headerShown: false,
          }}
        />

        <Stack.Screen
          name="reviews"
          options={{
            title: "Reviews",
          }}
        />

        <Stack.Screen
          name="getting-there"
          options={{
            headerShown: false,
          }}
        />

        <Stack.Screen
          name="road-route"
          options={{
            headerShown: false,
          }}
        />

        <Stack.Screen
          name="jeepney-guide"
          options={{
            title: "Jeepney Guide",
          }}
        />

        <Stack.Screen
          name="experimental-itineraries"
          options={{ headerShown: false }}
        />

        <Stack.Screen name="journey-map" options={{ headerShown: false }} />

        <Stack.Screen name="walking-map" options={{ headerShown: false }} />

        <Stack.Screen name="journey-details" options={{ headerShown: false }} />

        <Stack.Screen
          name="jeepney-starting-point"
          options={{
            headerShown: false,
          }}
        />

        <Stack.Screen
          name="jeepney-route-map"
          options={{
            headerShown: false,
          }}
        />
      </Stack>
    </>
  );
}
