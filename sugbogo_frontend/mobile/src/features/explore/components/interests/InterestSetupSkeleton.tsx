import { View } from "react-native";

import Skeleton from "@/shared/components/Skeleton";

/** Mirrors the interest setup card for accounts that last received it. */
export default function InterestSetupSkeleton() {
  return (
    <View
      testID="interest-setup-loading"
      className="mx-4 rounded-card border border-border-primary bg-surface p-4"
    >
      {/* Setup message */}
      <View className="flex-row items-start gap-3">
        <Skeleton className="h-10 w-10 rounded-full" />
        <View className="min-w-0 flex-1">
          <Skeleton className="my-1 h-5 w-2/3 rounded-md" />
          <Skeleton className="mt-1.5 h-4 w-full rounded-md" />
          <Skeleton className="mt-1 h-4 w-full rounded-md" />
          <Skeleton className="mb-0.5 mt-1 h-4 w-1/2 rounded-md" />
        </View>
      </View>

      {/* Setup action */}
      <Skeleton className="mt-4 h-11 w-40 rounded-full" />
    </View>
  );
}
