"""Represent explicit graph inputs independently of editable transit records."""

from dataclasses import dataclass

from django.contrib.gis.geos import GEOSException, GEOSGeometry
from rest_framework.exceptions import ValidationError

from apps.transit.services.development_connection_graph_service import digest
from apps.transit.services.route_connection_service import iter_eligible_route_pairs
from apps.transit.services.transfer_graph_storage_service import ordered_geometry_fingerprint
from apps.transit.services.transit_spatial_validation_service import TransitSpatialValidationService


@dataclass(frozen=True)
class GraphDirection:
    """Carry immutable, ordered geometry and display metadata for one managed direction."""

    variant_id: int
    route_id: int
    route_code: str
    geometry_hex: str
    origin_name: str
    destination_name: str

    @property
    def geometry(self):
        """Reconstruct a local GEOS object without exposing mutable draft inputs."""
        return GEOSGeometry(memoryview(bytes.fromhex(self.geometry_hex)))

    @property
    def discovery_input(self):
        """Return the ordered geometry and effective code consumed by discovery."""
        return self.geometry_hex, self.route_code

    @property
    def geometry_fingerprint(self):
        """Use the same ordered geometry fingerprint as stored snapshots."""
        return ordered_geometry_fingerprint(*self.discovery_input)


@dataclass(frozen=True)
class GraphInventory:
    """Freeze a validated route inventory sorted by managed variant ID."""

    directions: tuple[GraphDirection, ...]

    def eligible_pairs(self):
        """Plan the canonical pair inventory without running connection discovery."""
        return tuple(iter_eligible_route_pairs(
            {
                direction.variant_id: direction.geometry
                for direction in self.directions
            },
            {
                direction.variant_id: direction.route_code
                for direction in self.directions
            },
        ))

    def __post_init__(self):
        """Require one immutable entry per managed ID even for programmatic callers."""
        if type(self.directions) is not tuple or any(type(row) is not GraphDirection for row in self.directions):
            raise ValidationError("Use a frozen graph direction inventory.")
        ids = tuple(row.variant_id for row in self.directions)
        if ids != tuple(sorted(set(ids))):
            raise ValidationError("Graph inventory variant IDs must be unique and sorted.")

    @classmethod
    def from_payload(cls, payload):
        """Parse a graph-only envelope with explicit 2D WGS84 EWKT directions."""
        if not isinstance(payload, dict) or set(payload) != {"directions"} or not isinstance(payload["directions"], list):
            raise ValidationError("Expected a graph inventory with a directions array.")
        required = {"variant_id", "route_id", "route_code", "geometry", "origin_name", "destination_name"}
        directions = []
        seen = set()
        for row in payload["directions"]:
            if not isinstance(row, dict) or set(row) != required:
                raise ValidationError("Each graph direction needs exactly the inventory fields.")
            variant_id = row["variant_id"]
            route_id = row["route_id"]
            if (
                type(variant_id) is not int
                or not 0 < variant_id <= 2_147_483_647
                or type(route_id) is not int
                or not 0 < route_id <= 2_147_483_647
                or variant_id in seen
            ):
                raise ValidationError("Use distinct positive managed variant IDs and valid route IDs.")
            code = row["route_code"]
            if not isinstance(code, str) or not code.strip() or len(code) > 10:
                raise ValidationError("Graph route codes must contain between 1 and 10 characters.")
            for label in (row["origin_name"], row["destination_name"]):
                if not isinstance(label, str) or len(label) > 150:
                    raise ValidationError("Graph terminal names must be strings of at most 150 characters.")
            if not isinstance(row["geometry"], str):
                raise ValidationError("Graph direction geometry must be an EWKT string.")
            try:
                geometry = GEOSGeometry(row["geometry"])
            except (GEOSException, TypeError, ValueError) as error:
                raise ValidationError("Graph direction geometry is not valid EWKT.") from error
            TransitSpatialValidationService.validate_geometry(geometry)
            seen.add(variant_id)
            directions.append(GraphDirection(
                variant_id=variant_id,
                route_id=route_id,
                route_code=code,
                geometry_hex=geometry.hexewkb.decode(),
                origin_name=row["origin_name"],
                destination_name=row["destination_name"],
            ))
        return cls(tuple(sorted(directions, key=lambda direction: direction.variant_id)))

    @classmethod
    def from_revision(cls, revision):
        """Read immutable snapshots in stable managed-ID order without reading any edges."""
        snapshots = revision.route_snapshots.order_by("TGVS_VARIANT_ID").values_list(
            "TGVS_VARIANT_ID",
            "TGVS_ROUTE_ID",
            "TGVS_ROUTE_CODE",
            "TGVS_GEOMETRY",
            "TGVS_ORIGIN_NAME",
            "TGVS_DESTINATION_NAME",
        )
        return cls(tuple(
            GraphDirection(variant_id, route_id, code, geometry.hexewkb.decode(), origin, destination)
            for variant_id, route_id, code, geometry, origin, destination in snapshots
        ))

    @property
    def fingerprint(self):
        """Bind both discovery inputs and display metadata to the build request."""
        return digest([
            [row.variant_id, row.route_id, row.route_code, row.geometry_hex, row.origin_name, row.destination_name]
            for row in self.directions
        ])
