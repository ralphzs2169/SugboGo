"""Compute a bounded transfer result from two prepared route variants."""

import time
import tracemalloc
from collections.abc import Mapping
from dataclasses import dataclass

from django.contrib.gis.geos import LineString
from django.db import connection, transaction

from apps.transit.services.route_connection_service import (
    RouteConnection,
    RouteConnectionDiscoveryProgress,
    RouteConnectionService,
)

PAIR_EXACT_CHECKS = 100_000
PAIR_GENERATED_POSITIONS = 250_000
PAIR_RETAINED_CONNECTIONS = 50_000
PAIR_PYTHON_BYTES = 128 * 1024 * 1024
PAIR_SECONDS = 30


@dataclass(frozen=True)
class RouteConnectionPairResult:
    """Return typed connections and build metrics without a storage format."""

    connections: list[RouteConnection]
    progress: RouteConnectionDiscoveryProgress
    seconds: float
    python_peak_bytes: int


def build_route_connection_pair(
    *,
    route_geometries: Mapping[int, LineString],
    route_codes: Mapping[int, str],
    variant_pair: tuple[int, int],
) -> RouteConnectionPairResult:
    """Build one eligible pair in its own bounded, read-only transaction."""
    progress = RouteConnectionDiscoveryProgress()
    started = time.monotonic()
    tracemalloc.start()

    def enforce(
        execute,
        sql,
        params,
        many,
        context,
    ):
        """Check the pair's budgets before submitting more SQL."""
        if (
            time.monotonic() - started > PAIR_SECONDS
            or tracemalloc.get_traced_memory()[1] > PAIR_PYTHON_BYTES
            or progress.exact_spatial_checks > PAIR_EXACT_CHECKS
        ):
            raise ValueError("Pair resource budget exhausted.")
        return execute(sql, params, many, context)

    try:
        with transaction.atomic(), connection.execute_wrapper(enforce):
            with connection.cursor() as cursor:
                cursor.execute("SET TRANSACTION READ ONLY")
                cursor.execute("SET LOCAL statement_timeout = '5s'")
                cursor.execute("SET LOCAL work_mem = '16MB'")
                cursor.execute("SET LOCAL temp_file_limit = '128MB'")
            connections = RouteConnectionService.discover(
                route_geometries=route_geometries,
                route_codes=route_codes,
                variant_pair=variant_pair,
                progress=progress,
            )
        elapsed = time.monotonic() - started
        peak = tracemalloc.get_traced_memory()[1]
        if (
            elapsed > PAIR_SECONDS
            or peak > PAIR_PYTHON_BYTES
            or progress.exact_spatial_checks > PAIR_EXACT_CHECKS
            or progress.generated_connection_positions > PAIR_GENERATED_POSITIONS
            or len(connections) > PAIR_RETAINED_CONNECTIONS
        ):
            raise ValueError("Pair resource budget exhausted.")
        return RouteConnectionPairResult(
            connections=connections,
            progress=progress,
            seconds=elapsed,
            python_peak_bytes=peak,
        )
    finally:
        tracemalloc.stop()
