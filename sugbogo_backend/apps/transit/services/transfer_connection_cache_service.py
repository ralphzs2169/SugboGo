"""Keep checked transfer connections in memory, so that later searches do not read them again."""

from array import array
from collections import OrderedDict
from collections.abc import Callable, Hashable, Iterable, Iterator
from threading import Lock

from apps.transit.services.route_connection_service import RouteConnection, TransferValidationStatus
from apps.transit.services.stored_route_position_service import StoredRoutePosition

# Each connection takes 57 bytes, so this is about 17 MB in each server process.
MAXIMUM_CACHED_CONNECTIONS = 300_000

_STATUSES = tuple(TransferValidationStatus)
_FIELDS = 7


def _coordinates(position):
    """Read stored numbers directly instead of creating a map point."""
    stored = getattr(position, "coordinates", None)
    return stored if stored is not None else position.point.coords


class PairConnections:
    """Hold the usable connections of one directed pair as plain numbers in their original order."""

    def __init__(self, links: Iterable[RouteConnection]):
        self._values = array("d")
        self._statuses = bytearray()
        for link in links:
            self._values.extend((
                link.alighting_position.fraction,
                *_coordinates(link.alighting_position),
                link.boarding_position.fraction,
                *_coordinates(link.boarding_position),
                link.straight_line_distance_meters,
            ))
            self._statuses.append(_STATUSES.index(link.validation_status))

    def __len__(self):
        return len(self._statuses)

    def links(
        self,
        source: int,
        target: int,
        *,
        earliest_alighting: float | None = None,
        latest_boarding: float | None = None,
    ) -> Iterator[RouteConnection]:
        """Yield the connections within the bounds, using the same rounding as the graph readers."""
        earliest = -1.0 if earliest_alighting is None else round(earliest_alighting, 12)
        latest = 2.0 if latest_boarding is None else round(latest_boarding, 12)
        rows = zip(*[iter(self._values)] * _FIELDS, strict=True)
        for (alighting, alighting_x, alighting_y, boarding, boarding_x, boarding_y, distance), status in zip(
            rows, self._statuses, strict=True,
        ):
            if round(alighting, 12) < earliest or round(boarding, 12) > latest:
                continue
            yield RouteConnection(
                from_variant_id=source,
                to_variant_id=target,
                alighting_position=StoredRoutePosition.from_coordinates(alighting_x, alighting_y, alighting),
                boarding_position=StoredRoutePosition.from_coordinates(boarding_x, boarding_y, boarding),
                straight_line_distance_meters=distance,
                validation_status=_STATUSES[status],
            )


class TransferConnectionCache:
    """Share recently used pairs between searches, up to a total number of connections."""

    def __init__(self, maximum_connections: int = MAXIMUM_CACHED_CONNECTIONS):
        self._maximum = maximum_connections
        self._pairs = OrderedDict()
        self._total = 0
        self._lock = Lock()

    def get(self, key: Hashable, load: Callable[[], Iterable[RouteConnection]]) -> PairConnections:
        """Return the saved pair, or load it. The key must identify the graph and both route lines."""
        with self._lock:
            pair = self._pairs.get(key)
            if pair is not None:
                self._pairs.move_to_end(key)
                return pair
        # Two searches can load the same pair at once. Both results are the same.
        pair = PairConnections(load())
        with self._lock:
            if key not in self._pairs:
                self._pairs[key] = pair
                self._total += max(1, len(pair))
                while self._total > self._maximum:
                    _, oldest = self._pairs.popitem(last=False)
                    self._total -= max(1, len(oldest))
        return pair

    def clear(self):
        """Forget every pair."""
        with self._lock:
            self._pairs.clear()
            self._total = 0


transfer_connections = TransferConnectionCache()
