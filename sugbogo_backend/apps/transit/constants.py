DIRECT_ROUTE_SEARCH_RADIUS_METERS = 500
DIRECT_ROUTE_RESULT_LIMIT = 5
LANDMARK_CONTEXT_RADIUS_METERS = 200

# Planning assumptions for comparing journeys. They are not measured arrival times.
WALKING_METERS_PER_MINUTE = 75.0
# Streets are longer than the straight lines used by geometric search.
WALKING_DETOUR_FACTOR = 1.3
RIDE_METERS_PER_MINUTE = 200.0
BOARDING_WAIT_MINUTES = 5.0
# A transfer costs a second wait plus the effort of finding the next jeepney.
TRANSFER_MINUTES = 10.0
# A minute on foot feels longer than a minute on a jeepney. Used only to order suggestions.
WALKING_EFFORT_FACTOR = 1.5

# Ranking costs are expressed in straight-line walking meters.
STRAIGHT_LINE_WALKING_METERS_PER_MINUTE = WALKING_METERS_PER_MINUTE / WALKING_DETOUR_FACTOR
RIDE_COST_PER_METER = STRAIGHT_LINE_WALKING_METERS_PER_MINUTE / RIDE_METERS_PER_MINUTE
TRANSFER_PENALTY_METERS = TRANSFER_MINUTES * STRAIGHT_LINE_WALKING_METERS_PER_MINUTE
