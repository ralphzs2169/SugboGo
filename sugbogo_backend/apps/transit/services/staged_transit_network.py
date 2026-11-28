"""Resolve and validate complete transit mutations before applying a sealed graph."""

from collections import defaultdict

from django.contrib.gis.geos import GEOSException, GEOSGeometry
from django.db import connection
from rest_framework.exceptions import ValidationError

from apps.transit.models import JeepneyRoute, JeepneyRouteVariant, RouteTransitPoint, TransitPoint
from apps.transit.services.transfer_graph_inventory import GraphDirection, GraphInventory
from apps.transit.services.transit_spatial_validation_service import TransitSpatialValidationService


TABLES = {
    "routes": (JeepneyRoute, {"code"}),
    "points": (TransitPoint, {"name", "geometry"}),
    "directions": (JeepneyRouteVariant, {"route_id", "geometry", "point_ids"}),
}


def lock_transit_writes():
    """Exclude legacy transit writes using the approved importer's table lock order."""
    with connection.cursor() as cursor:
        cursor.execute("SET LOCAL lock_timeout = '10s'")
    TransitSpatialValidationService.lock_network()
    with connection.cursor() as cursor:
        cursor.execute(
            'LOCK TABLE "TRANSIT_POINT", "JEEPNEY_ROUTE", "JEEPNEY_ROUTE_VARIANT", '
            '"ROUTE_TRANSIT_POINT" IN SHARE ROW EXCLUSIVE MODE',
        )


def current_network():
    """Read the current canonical inventory, including every ordered membership."""
    routes = {
        str(key): code
        for key, code in JeepneyRoute.objects.values_list("pk", "JRT_CODE")
    }
    points = {
        str(key): [name, geometry.hexewkb.decode()]
        for key, name, geometry in TransitPoint.objects.values_list("pk", "TRPT_NAME", "TRPT_POINT")
    }
    memberships = defaultdict(list)
    for direction, point, sequence in RouteTransitPoint.objects.order_by(
        "JRV_ID_id", "RVTP_SEQUENCE",
    ).values_list("JRV_ID_id", "TRPT_ID_id", "RVTP_SEQUENCE"):
        stops = memberships[direction]
        if sequence != len(stops) + 1:
            raise ValidationError("The published network has inconsistent stop sequences.")
        stops.append(point)

    directions = {}
    for key, route, origin, destination, geometry in JeepneyRouteVariant.objects.values_list(
        "pk", "JRT_ID_id", "JRV_ORIGIN_ID_id", "JRV_DESTINATION_ID_id", "JRV_GEOMETRY",
    ):
        stops = memberships[key]
        if not stops or stops[0] != origin or stops[-1] != destination:
            raise ValidationError("The published network has inconsistent terminal memberships.")
        directions[str(key)] = [route, geometry.hexewkb.decode(), stops]
    return {"routes": routes, "points": points, "directions": directions}


def _geometry(value):
    """Parse an input geometry before validating its spatial type and dimensions."""
    if not isinstance(value, str):
        raise ValidationError("Transit geometry must be an EWKT or EWKB string.")
    try:
        return GEOSGeometry(value)
    except (GEOSException, ValueError, TypeError) as error:
        raise ValidationError("A staged transit geometry is malformed.") from error


def _identifier(value):
    """Distinguish positive managed IDs from temporary identifiers within a batch."""
    return (
        type(value) is int and 0 < value <= 2_147_483_647
        or type(value) is str and 0 < len(value) <= 80 and value == value.strip()
    )


def canonical_mutations(changes):
    """Validate the shape and order of trusted caller-proposed upserts and deletions."""
    if not isinstance(changes, dict) or changes.keys() - TABLES.keys():
        raise ValidationError("Supply route, point and direction mutation lists.")
    result = {}
    for name, (_, fields) in TABLES.items():
        rows = changes.get(name, [])
        if not isinstance(rows, list):
            raise ValidationError("Supply a list for each transit record type.")
        seen = set()
        for row in rows:
            if not isinstance(row, dict) or not _identifier(row.get("id")) or row["id"] in seen:
                raise ValidationError("Each mutation needs a distinct managed or temporary ID.")
            if set(row) == {"id", "delete"}:
                if row["delete"] is not True or type(row["id"]) is not int:
                    raise ValidationError("Only managed records can be deleted.")
            elif set(row) != fields | {"id"}:
                raise ValidationError("An upsert must provide every field for its transit record type.")
            seen.add(row["id"])
        result[name] = sorted(rows, key=lambda row: (type(row["id"]) is str, row["id"]))
    return result


def _reserve_id(model, occupied):
    """Reserve an actual managed identity from the same PostgreSQL sequence as legacy writers."""
    with connection.cursor() as cursor:
        while True:
            cursor.execute(
                "SELECT nextval(pg_get_serial_sequence(%s, %s))",
                [connection.ops.quote_name(model._meta.db_table), model._meta.pk.column],
            )
            identity = cursor.fetchone()[0]
            if str(identity) not in occupied:
                return identity


def _reference(value, allocated):
    """Resolve a positive managed reference or a temporary reference in its record type."""
    if not _identifier(value):
        raise ValidationError("A staged transit reference is invalid.")
    if type(value) is int:
        return value
    if value not in allocated:
        raise ValidationError("A staged transit reference was never declared.")
    return allocated[value]


def proposed_network(source, changes):
    """Resolve explicit upserts and deletes in memory without modifying published transit rows."""
    target = {
        name: records.copy()
        for name, records in source.items()
    }
    allocated = {
        name: {}
        for name in TABLES
    }
    for name, (model, _) in TABLES.items():
        for row in changes[name]:
            identity = row["id"]
            if type(identity) is str:
                allocated[name][identity] = _reserve_id(model, source[name])
            elif str(identity) not in source[name]:
                raise ValidationError("A managed record referenced by a mutation no longer exists.")

    for name, rows in changes.items():
        for row in rows:
            identity = str(_reference(row["id"], allocated[name]))
            if row.get("delete"):
                del target[name][identity]
            elif name == "routes":
                if not isinstance(row["code"], str):
                    raise ValidationError("A route code must be text.")
                target[name][identity] = row["code"].strip().upper()
            elif name == "points":
                geometry = _geometry(row["geometry"])
                target[name][identity] = [row["name"], geometry.hexewkb.decode()]
            else:
                if not isinstance(row["point_ids"], list):
                    raise ValidationError("Supply ordered point IDs for each direction.")
                geometry = _geometry(row["geometry"])
                target[name][identity] = [
                    _reference(row["route_id"], allocated["routes"]),
                    geometry.hexewkb.decode(),
                    [_reference(point, allocated["points"]) for point in row["point_ids"]],
                ]
    return target


def graph_inventory(network, *, validate=False):
    """Derive canonical graph inputs, optionally validating the complete proposed network."""
    routes = network["routes"]
    points = {}
    if validate:
        codes = set()
        for code in routes.values():
            if not isinstance(code, str) or not code.strip() or len(code) > 10 or code.casefold() in codes:
                raise ValidationError("Route codes must be nonempty and unique, ignoring case.")
            codes.add(code.casefold())
        for key, (name, value) in network["points"].items():
            point = _geometry(value)
            if not isinstance(name, str) or not name.strip() or len(name) > 150 or point.hasz:
                raise ValidationError("Transit points require valid names and two-dimensional geometry.")
            TransitSpatialValidationService.validate_point(point)
            points[int(key)] = TransitPoint(TRPT_ID=int(key), TRPT_NAME=name, TRPT_POINT=point)

    directions = []
    endpoints = set()
    for key in sorted(network["directions"], key=int):
        route, geometry, stops = network["directions"][key]
        if validate:
            if len(stops) < 2 or any(stop not in points for stop in stops) or str(route) not in routes:
                raise ValidationError("Each direction must reference its route and existing ordered stops.")
            identity = (route, stops[0], stops[-1])
            if identity in endpoints:
                raise ValidationError("A route cannot have duplicate directional endpoints.")
            endpoints.add(identity)
            TransitSpatialValidationService.validate_variant(
                _geometry(geometry), [points[stop] for stop in stops],
            )
        directions.append(GraphDirection(
            variant_id=int(key),
            route_id=route,
            route_code=routes[str(route)],
            geometry_hex=geometry,
            origin_name=network["points"][str(stops[0])][0],
            destination_name=network["points"][str(stops[-1])][0],
        ))
    return GraphInventory(tuple(directions))


def network_delta(source, target):
    """Derive an auditable, resolved mutation plan for each transit record type."""
    return {
        name: {
            "delete": sorted(source[name].keys() - rows.keys(), key=int),
            "write": {
                key: row
                for key, row in rows.items()
                if source[name].get(key) != row
            },
        }
        for name, rows in target.items()
    }


def apply_network_delta(source, changes):
    """Write the prevalidated delta and preserve unchanged records and membership IDs."""
    with connection.cursor() as cursor:
        cursor.execute('SET CONSTRAINTS unique_jeepney_route_code, unique_jeepney_route_direction DEFERRED')

    for key, code in changes["routes"]["write"].items():
        JeepneyRoute.objects.update_or_create(pk=int(key), defaults={"JRT_CODE": code})
    for key, (name, geometry) in changes["points"]["write"].items():
        TransitPoint.objects.update_or_create(
            pk=int(key),
            defaults={"TRPT_NAME": name, "TRPT_POINT": _geometry(geometry)},
        )
    JeepneyRouteVariant.objects.filter(pk__in=changes["directions"]["delete"]).delete()
    for key, (route, geometry, points) in changes["directions"]["write"].items():
        variant, created = JeepneyRouteVariant.objects.update_or_create(
            pk=int(key),
            defaults={
                "JRT_ID_id": route,
                "JRV_GEOMETRY": _geometry(geometry),
                "JRV_ORIGIN_ID_id": points[0],
                "JRV_DESTINATION_ID_id": points[-1],
            },
        )
        if created or source["directions"][key][2] != points:
            variant.route_transit_points.all().delete()
            RouteTransitPoint.objects.bulk_create([
                RouteTransitPoint(JRV_ID=variant, TRPT_ID_id=point, RVTP_SEQUENCE=sequence)
                for sequence, point in enumerate(points, start=1)
            ])
    JeepneyRoute.objects.filter(pk__in=changes["routes"]["delete"]).delete()
    TransitPoint.objects.filter(pk__in=changes["points"]["delete"]).delete()
    with connection.cursor() as cursor:
        cursor.execute('SET CONSTRAINTS unique_jeepney_route_code, unique_jeepney_route_direction IMMEDIATE')
