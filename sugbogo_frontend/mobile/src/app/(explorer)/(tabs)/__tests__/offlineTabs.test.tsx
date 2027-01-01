import { fireEvent, render } from "@testing-library/react-native";
import { router } from "expo-router";
import Toast from "react-native-toast-message";

import { useAuthStore } from "@/features/auth/store/auth.store";
import { useOfflineAccessStore } from "@/features/offline-routes/stores/offlineAccess.store";
import { useDeviceConnectivity } from "@/shared/network/deviceConnectivity";

import Community from "../community";
import Map from "../map";
import Profile from "../profile";

jest.mock("expo-router", () => ({
  router: { push: jest.fn() },
  useFocusEffect: (effect: () => void | (() => void)) => {
    jest.requireActual("react").useEffect(effect, [effect]);
  },
}));
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: jest.requireActual("react-native").View,
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));
jest.mock("react-native-toast-message", () => ({ show: jest.fn() }));
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock(
  "@/shared/components/SafePressable",
  () => jest.requireActual("react-native").Pressable,
);
const mockLive = jest.fn((_name: string) => null);
jest.mock("@/features/map/screens/MapScreen", () => () => mockLive("map"));
jest.mock(
  "@/features/community/screens/CommunityScreen",
  () => () => mockLive("community"),
);
jest.mock(
  "@/features/profile/screens/ProfileScreen",
  () => () => mockLive("profile"),
);

const tabs = [
  ["map", Map, "The map needs a connection"],
  ["community", Community, "Community needs a connection"],
  ["profile", Profile, "You're offline"],
] as const;

beforeEach(() => {
  jest.clearAllMocks();
  useAuthStore.setState({ isAuthenticated: false, user: null });
  useOfflineAccessStore.setState({
    sessionSuspended: true,
    ownerId: 7,
    recentExplore: null,
    reconnectRequest: 0,
  });
  useDeviceConnectivity.setState({ status: "offline" });
});

it.each(tabs)(
  "keeps %s usable offline without mounting its signed-in screen",
  async (name, Tab, title) => {
    const view = await render(<Tab />);
    expect(view.getByText(title)).toBeTruthy();
    expect(mockLive).not.toHaveBeenCalled();

    await fireEvent.press(view.getByRole("button", { name: "Try again" }));
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ text1: "You're still offline" }),
    );
    expect(useOfflineAccessStore.getState().reconnectRequest).toBe(0);
    useDeviceConnectivity.setState({ status: "online" });
    await fireEvent.press(view.getByRole("button", { name: "Try again" }));
    expect(useOfflineAccessStore.getState().reconnectRequest).toBe(1);

    useAuthStore.setState({ isAuthenticated: true });
    await view.rerender(<Tab />);
    expect(mockLive).toHaveBeenCalledWith(name);
    expect(view.queryByText(title)).toBeNull();
  },
);

it.each(tabs)(
  "shows nothing in %s without a session or offline access",
  async (_name, Tab) => {
    useOfflineAccessStore.setState({ sessionSuspended: false, ownerId: null });
    const view = await render(<Tab />);
    expect(view.toJSON()).toBeNull();
    expect(mockLive).not.toHaveBeenCalled();
  },
);

it("offers downloads only when this phone has some", async () => {
  const view = await render(<Map />);
  await fireEvent.press(view.getByRole("button", { name: "Open downloads" }));
  expect(router.push).toHaveBeenCalledWith("/offline-storage");
  await view.unmount();
  useOfflineAccessStore.setState({ ownerId: null });
  const empty = await render(<Map />);
  expect(empty.queryByRole("button", { name: "Open downloads" })).toBeNull();
  await empty.unmount();
  const profile = await render(<Profile />);
  expect(profile.queryByText("Saved journeys")).toBeNull();
});

it("locks account settings and links the saved content from Profile", async () => {
  const view = await render(<Profile />);
  expect(view.getByRole("button", { name: "Account Settings" })).toBeDisabled();
  await fireEvent.press(view.getByRole("button", { name: "Saved journeys" }));
  expect(router.push).toHaveBeenCalledWith("/offline-routes");
});
