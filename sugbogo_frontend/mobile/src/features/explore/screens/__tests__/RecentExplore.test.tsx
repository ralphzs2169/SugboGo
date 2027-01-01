import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { router } from "expo-router";
import useRecentExplore from "../../hooks/useRecentExplore";
import RecentExploreBusinessScreen from "../RecentExploreBusinessScreen";
import useOfflineBusinessSnapshots from "@/features/offline-pockets/hooks/useOfflineBusinessSnapshots";
import {
  recentBusinessDetails,
  projectRecentBusinessDetail,
} from "../../services/recentBusinessDetails.service";
import {
  businessFixture,
  snapshotFixture,
} from "@/features/offline-pockets/validation/__tests__/snapshotFixture";
import { useOfflineAccessStore } from "@/features/offline-routes/stores/offlineAccess.store";
import { useAuthStore } from "@/features/auth/store/auth.store";
import { suspendAuthSession } from "@/shared/api/authSessionGeneration.service";
jest.mock(
  "@/features/business-availability/hooks/useBusinessAvailability",
  () => ({
    __esModule: true,
    default: () => ({
      get: () => undefined,
      online: false,
      error: null,
      refetch: jest.fn(),
    }),
  }),
);

jest.mock("../../hooks/useRecentExplore", () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock(
  "@/features/offline-pockets/hooks/useOfflineBusinessSnapshots",
  () => ({ __esModule: true, default: jest.fn() }),
);
jest.mock("@react-native-async-storage/async-storage", () =>
  jest.requireActual(
    "@react-native-async-storage/async-storage/jest/async-storage-mock",
  ),
);
jest.mock("expo-router", () => ({
  router: {
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: jest.fn(() => true),
  },
  useFocusEffect: (effect: () => void | (() => void)) => {
    jest.requireActual("react").useEffect(effect, [effect]);
  },
  useIsFocused: () => true,
  useNavigation: () => ({
    isFocused: () => true,
    addListener: () => () => undefined,
  }),
}));
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: jest.requireActual("react-native").View,
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));
jest.mock(
  "@/shared/components/AppText",
  () => jest.requireActual("react-native").Text,
);
jest.mock(
  "@/shared/components/SafePressable",
  () => jest.requireActual("react-native").Pressable,
);
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("@/shared/components/SpecialtyTagChip", () => {
  const { Text } = jest.requireActual("react-native");
  return function MockChip({ tag }: { tag: { name: string } }) {
    return <Text>{tag.name}</Text>;
  };
});
jest.mock("expo-image", () => {
  const { View } = jest.requireActual("react-native");
  return {
    Image: Object.assign(
      function MockImage({ source }: { source: { uri: string } }) {
        return <View testID="cover" accessibilityLabel={source.uri} />;
      },
      { getCachePathAsync: jest.fn(async () => null) },
    ),
  };
});
jest.mock("@/features/offline-routes/hooks/useSavedJourneys", () => ({
  __esModule: true,
  default: jest.fn(() => ({ items: [] })),
}));
jest.mock("expo-linear-gradient", () => ({
  LinearGradient: jest.requireActual("react-native").View,
}));
jest.mock("@/shared/components/modals/FullScreenPhotoViewer", () => () => null);
jest.mock("../../components/business-profile/LandmarksSheet", () => () => null);
jest.mock("@/shared/components/ParticleBurst", () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock("../../components/business-profile/BusinessLocationMap", () => () => {
  throw new Error("Map mounted by local-only route");
});
jest.mock(
  "../../assets/getting-there-icons/route-map-option.svg",
  () => () => null,
);
jest.mock(
  "../../assets/getting-there-icons/jeep-route-option.svg",
  () => () => null,
);
jest.mock(
  "../../assets/getting-there-icons/book-ride-option.svg",
  () => () => null,
);
// Any accidental live-subtree mounting must fail, instead of merely hiding controls.
jest.mock("../LiveBusinessProfile", () => {
  const mounted = () => {
    throw new Error("Live profile mounted by local-only route");
  };
  return {
    __esModule: true,
    default: mounted,
    LiveBusinessQuickInfo: mounted,
    LiveBusinessVisitActions: mounted,
  };
});

let client: QueryClient;
const fetchedAt = Date.parse("2026-10-22T01:00:00Z");
const keys = [
  "explore-discovery",
  "explore-new-businesses",
  "explore-recommendations",
];
const titles = ["Hidden Gems", "New to SugboGo", "Based on your interests"];
function state() {
  return {
    grant: useOfflineAccessStore.getState().recentExplore,
    feeds: keys.map((key, index) => ({
      key,
      title: titles[index],
      fetchedAt,
      expiresAt: fetchedAt + 86_400_000,
      items: [
        {
          ...businessFixture(index + 1),
          business_name: `Local place ${index + 1}`,
          is_pocketed: false,
        },
      ],
    })),
    isPending: false,
  };
}

beforeEach(() => {
  onlineManager.setOnline(false);
  const generation = suspendAuthSession();
  useAuthStore.setState({
    user: null,
    isAuthenticated: false,
    isLoading: false,
  });
  useOfflineAccessStore.setState({
    ownerId: null,
    isRevoking: false,
    recentExplore: {
      ownerId: 7,
      apiScope: process.env.EXPO_PUBLIC_API_URL ?? "",
      generation,
    },
  });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  jest.mocked(useRecentExplore).mockReturnValue(state() as never);
  jest.mocked(useOfflineBusinessSnapshots).mockReturnValue({
    ownerId: null,
    isFetching: false,
    refetch: jest.fn(),
  } as never);
  jest.spyOn(recentBusinessDetails, "readLocal").mockResolvedValue(null);
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(async () => {
  await client.cancelQueries();
  client.clear();
  onlineManager.setOnline(true);
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

it.each(["recent", "offline-pocket"])(
  "renders %s details without importing any live profile effects",
  async (source) => {
    const grant = useOfflineAccessStore.getState().recentExplore!;
    jest
      .mocked(recentBusinessDetails.readLocal)
      .mockResolvedValue(
        projectRecentBusinessDetail(businessFixture(), Date.now()),
      );
    if (source === "offline-pocket") {
      jest.mocked(useOfflineBusinessSnapshots).mockReturnValue({
        ownerId: 7,
        data: {
          context: {
            apiScope: grant.apiScope,
            sessionGeneration: grant.generation,
          },
          entries: [{ status: "available", snapshot: snapshotFixture() }],
          covers: {},
        },
      } as never);
    }
    const view = await render(
      <QueryClientProvider client={client}>
        <RecentExploreBusinessScreen businessId={21} />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(view.getAllByText("Sugbo Cafe").length).toBeGreaterThan(0),
    );
    expect(view.getByText(/^Offline copy · Saved /)).toBeTruthy();
    expect(
      view.queryByRole("button", { name: /review|vouch|jeepney/i }),
    ).toBeNull();
  },
);

it.each([
  undefined,
  "",
  "  \n  ",
  "Use the blue gate.\nWalk behind the chapel.",
])(
  "displays only nonblank merchant directions from recent details (%s)",
  async (directions) => {
    jest
      .mocked(recentBusinessDetails.readLocal)
      .mockResolvedValue(
        projectRecentBusinessDetail(
          { ...businessFixture(), access_directions: directions },
          Date.now(),
        ),
      );
    const view = await render(
      <QueryClientProvider client={client}>
        <RecentExploreBusinessScreen businessId={21} />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(view.getAllByText("Sugbo Cafe").length).toBeGreaterThan(0),
    );
    if (directions?.trim()) {
      expect(view.getByText(directions)).toBeTruthy();
      expect(view.getByText("Merchant-provided")).toBeTruthy();
      expect(view.getByRole("header", { name: "Access notes" })).toBeTruthy();
      expect(view.queryByText("How to reach us")).toBeNull();
    } else {
      expect(view.queryByText("Merchant-provided")).toBeNull();
    }
    expect(view.getByText(/^Offline copy · Saved /)).toBeTruthy();
  },
);

it("shows unavailable when neither detail source is readable", async () => {
  const view = await render(
    <QueryClientProvider client={client}>
      <RecentExploreBusinessScreen businessId={21} />
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(view.getByText("Business unavailable offline")).toBeTruthy(),
  );
  expect(useAuthStore.getState().isAuthenticated).toBe(false);
});

it("stops displaying detail after the local grant is revoked", async () => {
  jest
    .mocked(recentBusinessDetails.readLocal)
    .mockResolvedValue(
      projectRecentBusinessDetail(businessFixture(), Date.now()),
    );
  const view = await render(
    <QueryClientProvider client={client}>
      <RecentExploreBusinessScreen businessId={21} />
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(view.getAllByText("Sugbo Cafe").length).toBeGreaterThan(0),
  );
  await act(async () => {
    useOfflineAccessStore.getState().setRecentExplore(null);
    jest
      .mocked(useRecentExplore)
      .mockReturnValue({ grant: null, feeds: [], isPending: false } as never);
  });
  await view.rerender(
    <QueryClientProvider client={client}>
      <RecentExploreBusinessScreen businessId={21} />
    </QueryClientProvider>,
  );
  expect(view.queryByText("Sugbo Cafe")).toBeNull();
});

it.each([true, false])(
  "returns to where the business was opened (page before it: %s)",
  async (hasPrevious) => {
    jest.mocked(router.canGoBack).mockReturnValue(hasPrevious);
    jest
      .mocked(recentBusinessDetails.readLocal)
      .mockResolvedValue(
        projectRecentBusinessDetail(businessFixture(), Date.now()),
      );
    const view = await render(
      <QueryClientProvider client={client}>
        <RecentExploreBusinessScreen businessId={21} />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(view.getAllByText("Sugbo Cafe").length).toBeGreaterThan(0),
    );
    await fireEvent.press(
      view.getAllByRole("button", { name: /go back|back/i })[0],
    );
    expect(router.back).toHaveBeenCalledTimes(hasPrevious ? 1 : 0);
    expect(router.replace).toHaveBeenCalledTimes(hasPrevious ? 0 : 1);
  },
);
