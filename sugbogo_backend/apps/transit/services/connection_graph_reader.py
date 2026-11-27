"""Define the revision-pinned reads required by directional itinerary search."""

from collections.abc import Iterable, Mapping
from typing import Protocol

from django.contrib.gis.geos import LineString

from apps.transit.services.route_connection_service import RouteConnection


class ConnectionBlockCost(Protocol):
    """Expose the full directed block's cost before any fraction filtering."""

    @property
    def count(self) -> int:
        """Return the number of source connection records."""
        ...

    @property
    def length(self) -> int:
        """Return the logical byte cost charged against the search budget."""
        ...


class ConnectionGraphReader(Protocol):
    """Read one stable graph revision in the same variant ID space as the search."""

    def validate_network(
        self,
        *,
        route_geometries: Mapping[int, LineString],
        route_codes: Mapping[int, str],
    ) -> None:
        """Reject route identities incompatible with this revision."""
        ...

    def nonempty_pairs(self) -> Iterable[tuple[int, int]]:
        """List the directed pairs that have connections."""
        ...

    def block(
        self,
        from_variant_id: int,
        to_variant_id: int,
        /,
    ) -> ConnectionBlockCost:
        """Return the pre-filter cost for a direction, including confirmed empties."""
        ...

    def connections(
        self,
        from_variant_id: int,
        to_variant_id: int,
        /,
        *,
        earliest_alighting: float | None = None,
        latest_boarding: float | None = None,
    ) -> Iterable[RouteConnection]:
        """Yield ordered connections with exact fractions and retain whole 12-decimal evidence groups at either bound."""
        ...
