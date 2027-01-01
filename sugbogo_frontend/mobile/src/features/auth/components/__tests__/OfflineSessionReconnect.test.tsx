import { act, render, waitFor } from "@testing-library/react-native";
import { focusManager, onlineManager } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { router } from "expo-router";
import { useEffect } from "react";
import { Text } from "react-native";

import { getCurrentUser } from "@/features/auth/api/auth.service";
import * as sessionRestoration from "@/features/auth/services/restoreSession.service";
import { useAuthStore } from "@/features/auth/store/auth.store";
import { restoreRecentExploreAccess } from "@/features/explore/services/recentExplore.service";
import { useOfflineAccessStore } from "@/features/offline-routes/stores/offlineAccess.store";
import {
  beginAuthSession,
  getAuthSessionGeneration,
  invalidateAuthSession,
  suspendAuthSession,
} from "@/shared/api/authSessionGeneration.service";
import {
  clearSessionTokens,
  getAccessToken,
} from "@/shared/api/storage.service";
import QueryPersistenceProvider from "@/shared/query/QueryPersistenceProvider";
import { queryClient } from "@/shared/query/queryClient";
import { createApiError } from "@/shared/utils/apiErrors";
import OfflineSessionReconnect from "../OfflineSessionReconnect";

let mockPathname = "/recent-explore";
jest.mock("expo-router", () => ({
  router: { replace: jest.fn() },
  usePathname: () => mockPathname,
}));
jest.mock("@react-native-async-storage/async-storage", () =>
  jest.requireActual(
    "@react-native-async-storage/async-storage/jest/async-storage-mock",
  ),
);
jest.mock("@/features/auth/api/auth.service", () => ({
  getCurrentUser: jest.fn(),
}));
jest.mock("@/shared/api/storage.service", () => ({
  getAccessToken: jest.fn(),
  clearSessionTokens: jest.fn(),
}));
jest.mock("@/features/offline-routes/services/offlineAccess.service", () => ({
  clearOfflineAccess: jest.fn(async () => undefined),
  getRestorableOfflineOwner: jest.fn(async () => null),
  rememberOfflineResources: jest.fn(async () => undefined),
}));
jest.mock("@/features/explore/services/recentExplore.service", () => ({
  restoreRecentExploreAccess: jest.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function localGrant(generation = getAuthSessionGeneration()) {
  return {
    ownerId: 7,
    apiScope: process.env.EXPO_PUBLIC_API_URL ?? "",
    generation,
  };
}

const mounted = jest.fn();
const requireRecovery = jest.fn();

/** Observes local presentation across changes to the authenticated query scope. */
function LocalContent() {
  const grant = useOfflineAccessStore((state) => state.recentExplore);
  useEffect(() => {
    mounted();
  }, []);
  return grant ? <Text>Local places</Text> : null;
}

function RecoveryRoot() {
  return (
    <QueryPersistenceProvider>
      <OfflineSessionReconnect onRecoveryRequired={requireRecovery} />
      <LocalContent />
    </QueryPersistenceProvider>
  );
}

beforeEach(() => {
  mockPathname = "/recent-explore";
  invalidateAuthSession();
  suspendAuthSession();
  onlineManager.setOnline(false);
  focusManager.setFocused(true);
  queryClient.clear();
  useAuthStore.setState({
    user: null,
    isAuthenticated: false,
    isLoading: false,
  });
  useOfflineAccessStore.setState({
    ownerId: null,
    isRevoking: false,
    recentExplore: localGrant(),
  });
  jest.mocked(getAccessToken).mockReset().mockResolvedValue("stored-token");
  jest.mocked(clearSessionTokens).mockReset().mockResolvedValue(true);
  jest.mocked(getCurrentUser).mockReset();
  jest
    .mocked(restoreRecentExploreAccess)
    .mockReset()
    .mockImplementation(async (generation) => localGrant(generation));
  jest.mocked(router.replace).mockClear();
  mounted.mockClear();
  jest.spyOn(sessionRestoration, "restoreSession");
});

afterEach(() => {
  queryClient.clear();
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it("validates on reconnect, preserves local access while pending, and routes only after success", async () => {
  const request = deferred<Awaited<ReturnType<typeof getCurrentUser>>>();
  jest.mocked(getCurrentUser).mockReturnValueOnce(request.promise);
  const view = await render(
    <OfflineSessionReconnect onRecoveryRequired={requireRecovery} />,
  );
  expect(sessionRestoration.restoreSession).not.toHaveBeenCalled();
  await act(async () => onlineManager.setOnline(true));
  expect(getCurrentUser).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState().isAuthenticated).toBe(false);
  expect(useOfflineAccessStore.getState().recentExplore?.ownerId).toBe(7);
  expect(router.replace).not.toHaveBeenCalled();
  await act(async () => request.resolve({ id: 7 } as never));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
  expect(router.replace).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it("routes definitive rejection to login and preserves session cleanup", async () => {
  jest
    .mocked(getCurrentUser)
    .mockRejectedValueOnce(createApiError("AUTH_ERROR"));
  const view = await render(
    <OfflineSessionReconnect onRecoveryRequired={requireRecovery} />,
  );
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith("/(auth)/login"),
  );
  expect(useAuthStore.getState().isAuthenticated).toBe(false);
  expect(useOfflineAccessStore.getState().recentExplore).toBeNull();
  expect(clearSessionTokens).toHaveBeenCalledTimes(1);
  expect(sessionRestoration.restoreSession).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it("retries transport failure on a later connection and removes event subscriptions on unmount", async () => {
  jest
    .mocked(getCurrentUser)
    .mockRejectedValue(createApiError("NETWORK_ERROR"));
  const view = await render(
    <OfflineSessionReconnect onRecoveryRequired={requireRecovery} />,
  );
  await act(async () => onlineManager.setOnline(true));
  expect(useAuthStore.getState().isAuthenticated).toBe(false);
  expect(router.replace).not.toHaveBeenCalled();
  expect(sessionRestoration.restoreSession).toHaveBeenCalledTimes(1);
  await act(async () => onlineManager.setOnline(false));
  await act(async () => onlineManager.setOnline(true));
  expect(sessionRestoration.restoreSession).toHaveBeenCalledTimes(2);
  await view.unmount();
  await act(async () => {
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
  });
  expect(sessionRestoration.restoreSession).toHaveBeenCalledTimes(2);
});

it("does not navigate from stale validation after a new session begins", async () => {
  const request = deferred<Awaited<ReturnType<typeof getCurrentUser>>>();
  jest.mocked(getCurrentUser).mockReturnValueOnce(request.promise);
  const view = await render(
    <OfflineSessionReconnect onRecoveryRequired={requireRecovery} />,
  );
  await act(async () => onlineManager.setOnline(true));
  await act(async () => {
    beginAuthSession();
    request.resolve({ id: 7 } as never);
  });
  expect(router.replace).not.toHaveBeenCalled();
  expect(useAuthStore.getState().isAuthenticated).toBe(false);
  await view.unmount();
});

it("keeps one restoration pending across a query scope change and a focus event", async () => {
  const request = deferred<Awaited<ReturnType<typeof getCurrentUser>>>();
  jest.mocked(getCurrentUser).mockReturnValue(request.promise);
  const generation = getAuthSessionGeneration();
  const view = await render(<RecoveryRoot />);
  const initialMounts = mounted.mock.calls.length;
  await act(async () => onlineManager.setOnline(true));
  expect(mounted).toHaveBeenCalledTimes(initialMounts);
  expect(getAuthSessionGeneration()).toBe(generation + 1);
  expect(view.getByText("Local places")).toBeTruthy();
  expect(useAuthStore.getState().isAuthenticated).toBe(false);
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  expect(sessionRestoration.restoreSession).toHaveBeenCalledTimes(1);
  expect(getCurrentUser).toHaveBeenCalledTimes(1);
  expect(router.replace).not.toHaveBeenCalled();
  await act(async () => request.resolve({ id: 7 } as never));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
  expect(router.replace).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState().isAuthenticated).toBe(true);
  expect(useOfflineAccessStore.getState().recentExplore).toBeNull();
  await view.unmount();
});

it("does not retry immediately for duplicate focus notifications", async () => {
  const first = deferred<Awaited<ReturnType<typeof getCurrentUser>>>();
  const second = deferred<Awaited<ReturnType<typeof getCurrentUser>>>();
  jest
    .mocked(getCurrentUser)
    .mockReturnValueOnce(first.promise)
    .mockReturnValue(second.promise);
  const view = await render(<RecoveryRoot />);
  await act(async () => onlineManager.setOnline(true));
  expect(getCurrentUser).toHaveBeenCalledTimes(1);
  await act(async () => first.reject(createApiError("NETWORK_ERROR")));
  await waitFor(() =>
    expect(restoreRecentExploreAccess).toHaveBeenCalledTimes(1),
  );
  expect(view.getByText("Local places")).toBeTruthy();
  expect(useAuthStore.getState().isAuthenticated).toBe(false);
  // Re-registering native focus listeners may emit true again without foregrounding.
  await act(async () => {
    focusManager.setFocused(undefined);
    focusManager.setFocused(true);
  });
  expect(sessionRestoration.restoreSession).toHaveBeenCalledTimes(1);
  expect(getCurrentUser).toHaveBeenCalledTimes(1);
  expect(router.replace).not.toHaveBeenCalled();
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  expect(sessionRestoration.restoreSession).toHaveBeenCalledTimes(2);
  expect(getCurrentUser).toHaveBeenCalledTimes(2);
  expect(view.getByText("Local places")).toBeTruthy();
  await act(async () => second.resolve({ id: 7 } as never));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
  expect(router.replace).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it("limits retries and cancels the pending retry when the app goes to the background", async () => {
  jest.useFakeTimers();
  jest
    .mocked(getCurrentUser)
    .mockRejectedValue(createApiError("NETWORK_ERROR"));
  const view = await render(
    <OfflineSessionReconnect onRecoveryRequired={requireRecovery} />,
  );

  await act(async () => onlineManager.setOnline(true));
  expect(getCurrentUser).toHaveBeenCalledTimes(1);
  await act(async () => focusManager.setFocused(false));
  await act(async () => jest.advanceTimersByTimeAsync(60_000));
  expect(getCurrentUser).toHaveBeenCalledTimes(1);

  await act(async () => focusManager.setFocused(true));
  expect(getCurrentUser).toHaveBeenCalledTimes(2);
  await act(async () => jest.advanceTimersByTimeAsync(60_000));
  expect(getCurrentUser).toHaveBeenCalledTimes(5);
  await act(async () => jest.advanceTimersByTimeAsync(60_000));
  expect(getCurrentUser).toHaveBeenCalledTimes(5);
  expect(useOfflineAccessStore.getState().sessionSuspended).toBe(true);
  await view.unmount();
});

it("honors Retry-After even when connectivity changes again", async () => {
  jest.useFakeTimers();
  jest
    .mocked(getCurrentUser)
    .mockRejectedValueOnce(
      Object.assign(new AxiosError("Rate limited"), {
        response: { status: 429, headers: { "retry-after": "60" } },
      }),
    )
    .mockResolvedValueOnce({ id: 7 } as never);
  const view = await render(
    <OfflineSessionReconnect onRecoveryRequired={requireRecovery} />,
  );

  await act(async () => onlineManager.setOnline(true));
  await act(async () => jest.advanceTimersByTimeAsync(10_000));
  await act(async () => {
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
  });
  await act(async () => jest.advanceTimersByTimeAsync(49_999));
  expect(getCurrentUser).toHaveBeenCalledTimes(1);
  expect(useOfflineAccessStore.getState().sessionSuspended).toBe(true);

  await act(async () => jest.advanceTimersByTimeAsync(1));
  expect(getCurrentUser).toHaveBeenCalledTimes(2);
  expect(useAuthStore.getState().isAuthenticated).toBe(true);
  await view.unmount();
});

it.each([7, null])(
  "reconnects without Recent Explore when the durable owner is %s",
  async (ownerId) => {
    useOfflineAccessStore.setState({ ownerId, recentExplore: null });
    jest.mocked(getCurrentUser).mockResolvedValueOnce({ id: 7 } as never);
    const view = await render(
      <OfflineSessionReconnect onRecoveryRequired={requireRecovery} />,
    );
    expect(getCurrentUser).not.toHaveBeenCalled();
    await act(async () => onlineManager.setOnline(true));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user?.id).toBe(7);
    await view.unmount();
  },
);

it.each(["/explore", "/map", "/community", "/profile"])(
  "stays on the %s tab throughout validation when no cached feed exists",
  async (path) => {
    mockPathname = path;
    useOfflineAccessStore.setState({ recentExplore: null });
    const validation = deferred<Awaited<ReturnType<typeof getCurrentUser>>>();
    jest.mocked(getCurrentUser).mockReturnValueOnce(validation.promise);
    const view = await render(
      <OfflineSessionReconnect onRecoveryRequired={requireRecovery} />,
    );

    await act(async () => onlineManager.setOnline(true));
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
    expect(useOfflineAccessStore.getState().sessionSuspended).toBe(true);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(router.replace).not.toHaveBeenCalled();

    await act(async () => {
      validation.resolve({
        id: 7,
        has_completed_interest_selection: true,
      } as never);
    });
    await waitFor(() =>
      expect(useAuthStore.getState().isAuthenticated).toBe(true),
    );
    expect(useOfflineAccessStore.getState().sessionSuspended).toBe(false);
    expect(router.replace).not.toHaveBeenCalled();
    await view.unmount();
  },
);

it.each([7, 8])(
  "keeps the Explore route and cache only for the validated owner %s",
  async (userId) => {
    mockPathname = "/explore";
    const key = ["explore-discovery"];
    const cached = { items: [{ id: 3 }] };
    queryClient.setQueryData(key, cached);
    jest.mocked(getCurrentUser).mockResolvedValueOnce({
      id: userId,
      has_completed_interest_selection: true,
    } as never);
    const view = await render(
      <OfflineSessionReconnect onRecoveryRequired={requireRecovery} />,
    );

    await act(async () => onlineManager.setOnline(true));
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(userId));
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
    if (userId === 7) {
      expect(router.replace).not.toHaveBeenCalled();
      expect(queryClient.getQueryData(key)).toEqual(cached);
    } else {
      expect(router.replace).toHaveBeenCalledWith("/");
      expect(queryClient.getQueryData(key)).toBeUndefined();
    }
    await view.unmount();
  },
);
