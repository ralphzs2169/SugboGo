import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

type RecommendationLayoutState = {
  ownerId: number | null;
  isPersonalized: boolean | null;
  remember: (ownerId: number, isPersonalized: boolean) => void;
};

/**
 * Remembers which For You layout the last signed-in account received.
 *
 * This only picks a matching placeholder while recommendations load. The server
 * response always decides what is finally shown.
 */
export const useRecommendationLayoutStore = create<RecommendationLayoutState>()(
  persist(
    (set) => ({
      ownerId: null,
      isPersonalized: null,
      remember: (ownerId, isPersonalized) => set({ ownerId, isPersonalized }),
    }),
    {
      name: "sugbogo_recommendation_layout",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ ownerId, isPersonalized }) => ({
        ownerId,
        isPersonalized,
      }),
    },
  ),
);
