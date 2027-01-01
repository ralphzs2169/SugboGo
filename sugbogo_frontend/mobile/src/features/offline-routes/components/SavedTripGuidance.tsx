import { View } from "react-native";

import { RouteBadge } from "@/features/explore/components/getting-there/ItineraryPresentation";
import { JourneyTimeline } from "@/features/explore/components/getting-there/JourneyTimeline";
import {
  formatJourneyDistance,
  formatTransferCount,
  formatTripTime,
} from "@/features/explore/utils/directJourney.utils";
import {
  journeyWalks,
  readWalkingPath,
  totalsWithPaths,
} from "@/features/explore/utils/walkingPath.utils";
import AppText from "@/shared/components/AppText";

import type { SavedTrip } from "../utils/savedTrip.utils";

/** Only the paths that were saved with the trip are available offline. */
function savedPaths(trip: SavedTrip) {
  return journeyWalks(trip).map((walk) =>
    walk.path ? readWalkingPath(walk, walk.path) : null,
  );
}

/** Lists the routes of a saved trip with its time and distances. */
export function SavedTripSummary({
  trip,
  prominent = false,
}: {
  trip: SavedTrip;
  /** Lead with the time, as the live guide does. */
  prominent?: boolean;
}) {
  const totals = totalsWithPaths(trip, savedPaths(trip));
  const ride = `${formatJourneyDistance(totals.ride_distance_meters)} ride`;
  const time = totals.estimated_minutes
    ? `About ${formatTripTime(totals.estimated_minutes)}`
    : null;
  const title = prominent ? (time ?? ride) : null;
  return (
    <View className={prominent ? "gap-1" : "gap-2"}>
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
        {title && (
          <AppText weight="bold" className="text-base text-text-primary">
            {title}
          </AppText>
        )}
        <View className="flex-row flex-wrap items-center gap-1">
          {trip.ride_legs.map((ride, index) => (
            <View key={ride.variant_id} className="flex-row items-center gap-1">
              {index > 0 && (
                <AppText className="text-xs text-text-secondary">→</AppText>
              )}
              <RouteBadge code={ride.route_code} index={index} compact />
            </View>
          ))}
        </View>
      </View>
      <AppText className="text-xs leading-5 text-text-secondary">
        {[
          time,
          formatTransferCount(trip.transfer_count),
          ride,
          `~${formatJourneyDistance(totals.walking_distance_meters)} walk`,
        ]
          .filter((fact) => fact && fact !== title)
          .join(" · ")}
      </AppText>
    </View>
  );
}

/** Shows the same steps as the live guide, without a map or a connection. */
export function SavedTripSteps({
  trip,
  destinationName,
}: {
  trip: SavedTrip;
  destinationName: string;
}) {
  return (
    <JourneyTimeline
      detail={trip}
      destinationName={destinationName}
      walkingPaths={savedPaths(trip)}
    />
  );
}
