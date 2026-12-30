"""Read one sealed transfer graph using original artifact read-budget units."""

from contextlib import closing
from dataclasses import dataclass

from django.db.models import F, FloatField, Func

from apps.transit.services.coordinate_route_matching_service import RoutePosition
from apps.transit.services.prepared_route_service import prepared_route
from apps.transit.services.route_connection_service import RouteConnection, TransferValidationStatus
from apps.transit.services.stored_route_position_service import StoredRoutePosition
from apps.transit.services.transfer_graph_logical_budget import LOGICAL_BYTE_VERSION
from apps.transit.services.transfer_graph_storage_service import ordered_geometry_fingerprint
from apps.transit.transfer_graph_models import (
    TransferGraphConnection,
    TransferGraphRevision,
    TransferGraphRevisionPair,
    TransferGraphRouteSnapshot,
)

CONNECTION_FETCH_SIZE = 1_000


@dataclass(frozen=True)
class _DirectedBlock:
    """Address one direction and charge its complete artifact block cost."""

    direction_id: int
    count: int
    length: int


def ordered_connections(
    direction_id: int,
    *,
    alighting_bound: float | None = None,
    boarding_bound: float | None = None,
):
    """Select an ordered direction with a conservative SQL range around rounding groups."""
    query = TransferGraphConnection.objects.filter(TGDR_ID_id=direction_id)
    # Exact membership in an evidence group uses Python rounding, as in the file reader.
    if alighting_bound is not None:
        query = query.filter(TGCO_ALIGHT_FRACTION__gte=alighting_bound - 1e-12)
    if boarding_bound is not None:
        query = query.filter(TGCO_BOARD_FRACTION__lte=boarding_bound + 1e-12)
    return query.order_by("TGCO_ALIGHT_FRACTION", "TGCO_BOARD_FRACTION")


def stored_connection(
    record: TransferGraphConnection,
    source: int,
    target: int,
) -> RouteConnection:
    """Reconstruct the existing typed record without rounding or extra queries."""
    return RouteConnection(
        from_variant_id=source,
        to_variant_id=target,
        alighting_position=RoutePosition(record.TGCO_ALIGHT_POINT, record.TGCO_ALIGHT_FRACTION),
        boarding_position=RoutePosition(record.TGCO_BOARD_POINT, record.TGCO_BOARD_FRACTION),
        straight_line_distance_meters=record.TGCO_DISTANCE_METERS,
        validation_status=TransferValidationStatus(record.TGCO_VALIDATION_STATUS),
    )


def _coordinate(function: str, field: str):
    """Select one exact coordinate of a stored point."""
    return Func(F(field), function=function, output_field=FloatField())


def directed_summaries(revision_id: int):
    """Select the compact directed metadata for one revision via pair membership."""
    return TransferGraphRevisionPair.objects.filter(TGRV_ID_id=revision_id).values_list(
        "TGMP_LOW__TGVS_VARIANT_ID",
        "TGMP_HIGH__TGVS_VARIANT_ID",
        "TGPR_ID__directions__TGDR_REVERSED",
        "TGPR_ID__directions__TGDR_ID",
        "TGPR_ID__directions__TGDR_CONNECTION_COUNT",
        "TGMP_ARTIFACT_FORWARD_BYTES",
        "TGMP_ARTIFACT_REVERSE_BYTES",
    )


class PostgreSQLConnectionGraphReader:
    """Serve directed adjacency and verified costs from a single sealed revision."""

    uncovered_variant_ids = ()

    def __init__(self, revision_id: int):
        """Validate the pin and load only compact inventory and directed summaries."""
        if type(revision_id) is not int or revision_id <= 0:
            raise ValueError("A valid database graph revision ID is required.")
        try:
            revision = TransferGraphRevision.objects.get(pk=revision_id)
        except TransferGraphRevision.DoesNotExist as error:
            raise ValueError("Database graph revision does not exist.") from error
        if revision.TGRV_STATE != TransferGraphRevision.State.SEALED:
            raise ValueError("Database graph revision must be sealed.")
        if (
            revision.TGRV_ARTIFACT_REVISION is None
            and revision.TGRV_LOGICAL_BYTE_VERSION != LOGICAL_BYTE_VERSION
        ):
            raise ValueError("Database graph revision has no verified logical budget metadata.")

        self.revision_id = revision.pk
        self.revision = revision.TGRV_ARTIFACT_REVISION or f"postgresql-{revision.pk}"
        self._identities = dict(TransferGraphRouteSnapshot.objects.filter(
            TGRV_ID_id=revision.pk,
        ).values_list("TGVS_VARIANT_ID", "TGVS_GEOMETRY_FINGERPRINT"))
        self.variant_count = len(self._identities)
        self._blocks = {}
        rows = directed_summaries(revision.pk)
        for low, high, reverse, direction, count, forward_bytes, reverse_bytes in rows.iterator():
            pair = (high, low) if reverse else (low, high)
            length = reverse_bytes if reverse else forward_bytes
            if direction is None or length is None or (count == 0) != (length == 0):
                raise ValueError("Database graph has inconsistent directed read costs.")
            self._blocks[pair] = _DirectedBlock(direction_id=direction, count=count, length=length)

    def validate_network(
        self,
        *,
        route_geometries,
        route_codes,
    ):
        """Check the exact ordered geometry and code of every supplied direction."""
        if route_geometries.keys() != self._identities.keys() or route_codes.keys() != self._identities.keys():
            raise ValueError("The supplied inventory does not match the pinned graph revision.")
        for variant_id, geometry in route_geometries.items():
            fingerprint = ordered_geometry_fingerprint(prepared_route(geometry).hexewkb, route_codes[variant_id])
            if fingerprint != self._identities[variant_id]:
                raise ValueError(f"Route variant {variant_id} does not match the pinned graph revision.")

    def nonempty_pairs(self):
        """List nonempty directed adjacencies using only revision summaries."""
        return (pair for pair, block in self._blocks.items() if block.count)

    def block(
        self,
        from_variant_id: int,
        to_variant_id: int,
    ):
        """Return full unfiltered cost, raising for absent directions."""
        pair = (from_variant_id, to_variant_id)
        if any(type(variant_id) is not int for variant_id in pair):
            raise KeyError(pair)
        return self._blocks[pair]

    def connections(
        self,
        from_variant_id: int,
        to_variant_id: int,
        *,
        earliest_alighting: float | None = None,
        latest_boarding: float | None = None,
    ):
        """Stream ordered edges and preserve whole evidence groups at either bound."""
        block = self.block(from_variant_id, to_variant_id)
        if not block.count:
            return

        alighting_bound = round(earliest_alighting, 12) if earliest_alighting is not None else None
        boarding_bound = round(latest_boarding, 12) if latest_boarding is not None else None
        rows = ordered_connections(
            block.direction_id,
            alighting_bound=alighting_bound,
            boarding_bound=boarding_bound,
        )
        # Plain numbers avoid building map points for connections that the search discards.
        values = rows.values_list(
            "TGCO_ALIGHT_FRACTION",
            _coordinate("ST_X", "TGCO_ALIGHT_POINT"),
            _coordinate("ST_Y", "TGCO_ALIGHT_POINT"),
            "TGCO_BOARD_FRACTION",
            _coordinate("ST_X", "TGCO_BOARD_POINT"),
            _coordinate("ST_Y", "TGCO_BOARD_POINT"),
            "TGCO_DISTANCE_METERS",
            "TGCO_VALIDATION_STATUS",
        )
        with closing(values.iterator(chunk_size=CONNECTION_FETCH_SIZE)) as records:
            for (
                alighting, alighting_x, alighting_y, boarding, boarding_x, boarding_y, distance, status,
            ) in records:
                if (
                    alighting_bound is not None and round(alighting, 12) < alighting_bound
                ) or (
                    boarding_bound is not None and round(boarding, 12) > boarding_bound
                ):
                    continue
                if None in (alighting_x, alighting_y, boarding_x, boarding_y):
                    raise ValueError("Database graph has an empty connection point.")
                yield RouteConnection(
                    from_variant_id=from_variant_id,
                    to_variant_id=to_variant_id,
                    alighting_position=StoredRoutePosition.from_coordinates(
                        alighting_x, alighting_y, alighting,
                    ),
                    boarding_position=StoredRoutePosition.from_coordinates(
                        boarding_x, boarding_y, boarding,
                    ),
                    straight_line_distance_meters=distance,
                    validation_status=TransferValidationStatus(status),
                )
