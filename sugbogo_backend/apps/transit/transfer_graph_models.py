"""Revisioned storage for the directed transit connection graph."""

from django.contrib.gis.db import models as gis_models
from django.db import models

from apps.transit.services.route_connection_service import TransferValidationStatus

SHA256_PATTERN = r"^[0-9a-f]{64}$"


class TransferGraphRevision(models.Model):
    """An inventory and its pair membership, sealed together after validation."""

    class State(models.TextChoices):
        BUILDING = "building"
        SEALED = "sealed"
        FAILED = "failed"

    TGRV_ID = models.BigAutoField(primary_key=True)
    TGRV_DISCOVERY_FINGERPRINT = models.CharField(max_length=64)
    TGRV_ARTIFACT_IMPORT_KEY = models.CharField(max_length=64, null=True, unique=True)
    TGRV_ARTIFACT_REVISION = models.CharField(max_length=64, null=True)
    TGRV_LOGICAL_BYTE_VERSION = models.PositiveSmallIntegerField(null=True)
    TGRV_STATE = models.CharField(
        max_length=8,
        choices=State,
        default=State.BUILDING,
    )
    TGRV_CREATED_AT = models.DateTimeField(auto_now_add=True)
    TGRV_SEALED_AT = models.DateTimeField(null=True)

    class Meta:
        db_table = "TRANSFER_GRAPH_REVISION"
        indexes = [
            models.Index(fields=["TGRV_STATE", "TGRV_ID"], name="tgrv_state_id_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(TGRV_LOGICAL_BYTE_VERSION__isnull=True)
                    | models.Q(TGRV_LOGICAL_BYTE_VERSION=1, TGRV_ARTIFACT_REVISION__isnull=True)
                ),
                name="tgrv_native_logical_byte_version",
            ),
            models.CheckConstraint(
                condition=models.Q(TGRV_DISCOVERY_FINGERPRINT__regex=SHA256_PATTERN),
                name="tgrv_discovery_sha256",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(TGRV_ARTIFACT_IMPORT_KEY__isnull=True, TGRV_ARTIFACT_REVISION__isnull=True)
                    | models.Q(
                        TGRV_ARTIFACT_IMPORT_KEY__isnull=False,
                        TGRV_ARTIFACT_REVISION__isnull=False,
                        TGRV_ARTIFACT_IMPORT_KEY__regex=SHA256_PATTERN,
                        TGRV_ARTIFACT_REVISION__regex=SHA256_PATTERN,
                    )
                ),
                name="tgrv_artifact_provenance",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(TGRV_STATE="sealed", TGRV_SEALED_AT__isnull=False)
                    | models.Q(TGRV_STATE__in=["building", "failed"], TGRV_SEALED_AT__isnull=True)
                ),
                name="tgrv_valid_state",
            ),
        ]


class TransferGraphRouteSnapshot(models.Model):
    """Capture a routing direction without dependencies on editable transit rows."""

    TGVS_ID = models.BigAutoField(primary_key=True)
    TGRV_ID = models.ForeignKey(
        TransferGraphRevision,
        on_delete=models.PROTECT,
        db_column="TGRV_ID",
        db_index=False,
        related_name="route_snapshots",
    )
    TGVS_VARIANT_ID = models.PositiveIntegerField()
    TGVS_ROUTE_ID = models.PositiveIntegerField()
    TGVS_ROUTE_CODE = models.CharField(max_length=10)
    TGVS_ORIGIN_NAME = models.CharField(max_length=150)
    TGVS_DESTINATION_NAME = models.CharField(max_length=150)
    TGVS_GEOMETRY = gis_models.LineStringField(
        srid=4326,
        spatial_index=False,
    )
    # Match the itinerary fingerprint, which binds both vertex order and route code.
    TGVS_GEOMETRY_FINGERPRINT = models.CharField(max_length=64)

    class Meta:
        db_table = "TRANSFER_GRAPH_ROUTE_SNAPSHOT"
        constraints = [
            models.UniqueConstraint(
                fields=["TGRV_ID", "TGVS_VARIANT_ID"],
                name="tgvs_revision_variant_unique",
            ),
            models.CheckConstraint(
                condition=models.Q(TGVS_VARIANT_ID__gt=0, TGVS_ROUTE_ID__gt=0),
                name="tgvs_positive_managed_ids",
            ),
            models.CheckConstraint(
                condition=models.Q(TGVS_GEOMETRY_FINGERPRINT__regex=SHA256_PATTERN),
                name="tgvs_geometry_sha256",
            ),
        ]


class TransferGraphPairResult(models.Model):
    """Share one canonical unordered calculation across compatible revisions."""

    class State(models.TextChoices):
        PENDING = "pending"
        PROCESSING = "processing"
        COMPLETED = "completed"
        EMPTY = "empty"
        FAILED = "failed"

    TGPR_ID = models.BigAutoField(primary_key=True)
    TGPR_LOW_VARIANT_ID = models.PositiveIntegerField()
    TGPR_HIGH_VARIANT_ID = models.PositiveIntegerField()
    TGPR_LOW_FINGERPRINT = models.CharField(max_length=64)
    TGPR_HIGH_FINGERPRINT = models.CharField(max_length=64)
    TGPR_DISCOVERY_FINGERPRINT = models.CharField(max_length=64)
    TGPR_STATE = models.CharField(
        max_length=10,
        choices=State,
        default=State.PENDING,
    )
    TGPR_CREATED_AT = models.DateTimeField(auto_now_add=True)
    TGPR_UPDATED_AT = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "TRANSFER_GRAPH_PAIR_RESULT"
        indexes = [
            models.Index(
                fields=["TGPR_STATE", "TGPR_UPDATED_AT"],
                name="tgpr_state_updated_idx",
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=[
                    "TGPR_LOW_VARIANT_ID",
                    "TGPR_HIGH_VARIANT_ID",
                    "TGPR_LOW_FINGERPRINT",
                    "TGPR_HIGH_FINGERPRINT",
                    "TGPR_DISCOVERY_FINGERPRINT",
                ],
                name="tgpr_pair_inputs_unique",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    TGPR_LOW_VARIANT_ID__gt=0,
                    TGPR_LOW_VARIANT_ID__lt=models.F("TGPR_HIGH_VARIANT_ID"),
                ),
                name="tgpr_canonical_pair",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    TGPR_LOW_FINGERPRINT__regex=SHA256_PATTERN,
                    TGPR_HIGH_FINGERPRINT__regex=SHA256_PATTERN,
                    TGPR_DISCOVERY_FINGERPRINT__regex=SHA256_PATTERN,
                ),
                name="tgpr_inputs_sha256",
            ),
            models.CheckConstraint(
                condition=models.Q(TGPR_STATE__in=["pending", "processing", "completed", "empty", "failed"]),
                name="tgpr_valid_state",
            ),
        ]


class TransferGraphRevisionPair(models.Model):
    """Associate a revision's two snapshots with a compatible shared pair result."""

    TGMP_ID = models.BigAutoField(primary_key=True)
    TGRV_ID = models.ForeignKey(
        TransferGraphRevision,
        on_delete=models.PROTECT,
        db_column="TGRV_ID",
        db_index=False,
        related_name="pair_memberships",
    )
    TGPR_ID = models.ForeignKey(
        TransferGraphPairResult,
        on_delete=models.PROTECT,
        db_column="TGPR_ID",
        related_name="revision_memberships",
    )
    TGMP_LOW = models.ForeignKey(
        TransferGraphRouteSnapshot,
        on_delete=models.PROTECT,
        db_column="TGMP_LOW_ID",
        db_index=False,
        related_name="pairs_as_low",
    )
    TGMP_HIGH = models.ForeignKey(
        TransferGraphRouteSnapshot,
        on_delete=models.PROTECT,
        db_column="TGMP_HIGH_ID",
        db_index=False,
        related_name="pairs_as_high",
    )
    # These columns also hold native costs under the versioned legacy wire format.
    TGMP_ARTIFACT_FORWARD_BYTES = models.PositiveBigIntegerField(null=True)
    TGMP_ARTIFACT_REVERSE_BYTES = models.PositiveBigIntegerField(null=True)

    class Meta:
        db_table = "TRANSFER_GRAPH_REVISION_PAIR"
        indexes = [
            models.Index(fields=["TGMP_LOW", "TGRV_ID"], name="tgmp_low_revision_idx"),
            models.Index(fields=["TGMP_HIGH", "TGRV_ID"], name="tgmp_high_revision_idx"),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["TGRV_ID", "TGMP_LOW", "TGMP_HIGH"],
                name="tgmp_revision_pair_unique",
            ),
            models.CheckConstraint(
                condition=~models.Q(TGMP_LOW=models.F("TGMP_HIGH")),
                name="tgmp_distinct_snapshots",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(TGMP_ARTIFACT_FORWARD_BYTES__isnull=True, TGMP_ARTIFACT_REVERSE_BYTES__isnull=True)
                    | models.Q(TGMP_ARTIFACT_FORWARD_BYTES__isnull=False, TGMP_ARTIFACT_REVERSE_BYTES__isnull=False)
                ),
                name="tgmp_both_artifact_byte_costs",
            ),
        ]


class TransferGraphDirection(models.Model):
    """Store adjacency and the unfiltered read cost for one direction of a result."""

    TGDR_ID = models.BigAutoField(primary_key=True)
    TGPR_ID = models.ForeignKey(
        TransferGraphPairResult,
        on_delete=models.PROTECT,
        db_column="TGPR_ID",
        db_index=False,
        related_name="directions",
    )
    TGDR_REVERSED = models.BooleanField()
    TGDR_CONNECTION_COUNT = models.PositiveIntegerField(default=0)
    TGDR_BYTE_COUNT = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "TRANSFER_GRAPH_DIRECTION"
        constraints = [
            models.UniqueConstraint(
                fields=["TGPR_ID", "TGDR_REVERSED"],
                name="tgdr_pair_direction_unique",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(TGDR_CONNECTION_COUNT=0, TGDR_BYTE_COUNT=0)
                    | models.Q(TGDR_CONNECTION_COUNT__gt=0, TGDR_BYTE_COUNT__gt=0)
                ),
                name="tgdr_consistent_read_cost",
            ),
        ]


class TransferGraphConnection(models.Model):
    """Keep one exact directed transfer position and its evidence."""

    TGCO_ID = models.BigAutoField(primary_key=True)
    TGDR_ID = models.ForeignKey(
        TransferGraphDirection,
        on_delete=models.PROTECT,
        db_column="TGDR_ID",
        db_index=False,
        related_name="connections",
    )
    TGCO_ALIGHT_FRACTION = models.FloatField()
    TGCO_BOARD_FRACTION = models.FloatField()
    TGCO_ALIGHT_POINT = gis_models.PointField(srid=4326, spatial_index=False)
    TGCO_BOARD_POINT = gis_models.PointField(srid=4326, spatial_index=False)
    TGCO_DISTANCE_METERS = models.FloatField()
    TGCO_VALIDATION_STATUS = models.CharField(
        max_length=20,
        choices=[(state.value, state.value) for state in TransferValidationStatus],
    )

    class Meta:
        db_table = "TRANSFER_GRAPH_CONNECTION"
        constraints = [
            models.UniqueConstraint(
                fields=["TGDR_ID", "TGCO_ALIGHT_FRACTION", "TGCO_BOARD_FRACTION"],
                name="tgco_direction_positions_unique",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    TGCO_ALIGHT_FRACTION__gt=0.0,
                    TGCO_ALIGHT_FRACTION__lte=1.0,
                    TGCO_BOARD_FRACTION__gte=0.0,
                    TGCO_BOARD_FRACTION__lt=1.0,
                ),
                name="tgco_valid_fractions",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    TGCO_DISTANCE_METERS__gte=0.0,
                    TGCO_DISTANCE_METERS__lt=float("inf"),
                ),
                name="tgco_finite_distance",
            ),
            models.CheckConstraint(
                condition=models.Q(TGCO_VALIDATION_STATUS__in=[state.value for state in TransferValidationStatus]),
                name="tgco_valid_evidence_status",
            ),
        ]


class TransferGraphActiveRevision(models.Model):
    """The optional singleton pointer to a sealed graph revision."""

    TGAR_ID = models.PositiveSmallIntegerField(primary_key=True, default=1)
    TGRV_ID = models.ForeignKey(
        TransferGraphRevision,
        on_delete=models.PROTECT,
        db_column="TGRV_ID",
        related_name="active_pointers",
    )

    class Meta:
        db_table = "TRANSFER_GRAPH_ACTIVE_REVISION"
        constraints = [
            models.CheckConstraint(condition=models.Q(TGAR_ID=1), name="tgar_singleton"),
        ]


class TransferGraphLogicalDirection(models.Model):
    """Bind a durable wire-format direction ID to one managed variant."""

    TGLD_ID = models.PositiveBigIntegerField(primary_key=True)
    TGLD_VARIANT_ID = models.PositiveIntegerField(unique=True)

    class Meta:
        db_table = "TRANSFER_GRAPH_LOGICAL_DIRECTION"
        constraints = [
            models.CheckConstraint(
                condition=models.Q(TGLD_ID__gt=0, TGLD_VARIANT_ID__gt=0),
                name="tgld_positive_ids",
            ),
        ]


class TransferGraphPairCompatibility(models.Model):
    """Record an exact replay of one sealed artifact pair under a native fingerprint."""

    TGPC_ID = models.BigAutoField(primary_key=True)
    TGPC_SOURCE = models.ForeignKey(
        TransferGraphRevisionPair,
        on_delete=models.PROTECT,
        db_column="TGPC_SOURCE_ID",
        db_index=False,
        related_name="compatibility_receipts",
    )
    TGPC_NATIVE_FINGERPRINT = models.CharField(max_length=64)
    TGPC_RECORD_SHA256 = models.CharField(max_length=64)
    TGPC_LOW_LOGICAL_ID = models.PositiveBigIntegerField()
    TGPC_HIGH_LOGICAL_ID = models.PositiveBigIntegerField()
    TGPC_CREATED_AT = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "TRANSFER_GRAPH_PAIR_COMPATIBILITY"
        constraints = [
            models.UniqueConstraint(
                fields=["TGPC_SOURCE", "TGPC_NATIVE_FINGERPRINT"],
                name="tgpc_source_native_unique",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    TGPC_NATIVE_FINGERPRINT__regex=SHA256_PATTERN,
                    TGPC_RECORD_SHA256__regex=SHA256_PATTERN,
                    TGPC_LOW_LOGICAL_ID__gt=0,
                    TGPC_HIGH_LOGICAL_ID__gt=0,
                ) & ~models.Q(TGPC_LOW_LOGICAL_ID=models.F("TGPC_HIGH_LOGICAL_ID")),
                name="tgpc_valid_proof_identity",
            ),
        ]


class TransferGraphBuild(models.Model):
    """Bind a resumable inactive draft to one base, inventory and discovery profile."""

    TGBL_ID = models.BigAutoField(primary_key=True)
    TGBL_BASE = models.ForeignKey(
        TransferGraphRevision,
        on_delete=models.PROTECT,
        db_column="TGBL_BASE_ID",
        db_index=False,
        related_name="incremental_builds",
    )
    TGBL_TARGET = models.OneToOneField(
        TransferGraphRevision,
        on_delete=models.PROTECT,
        db_column="TGBL_TARGET_ID",
        related_name="incremental_build",
    )
    TGBL_KEY = models.CharField(max_length=64, unique=True)
    TGBL_INVENTORY_FINGERPRINT = models.CharField(max_length=64)
    TGBL_CREATED_AT = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "TRANSFER_GRAPH_BUILD"
        indexes = [
            models.Index(fields=["TGBL_BASE", "TGBL_ID"], name="tgbl_base_build_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=~models.Q(TGBL_BASE=models.F("TGBL_TARGET")),
                name="tgbl_distinct_revisions",
            ),
            models.CheckConstraint(
                condition=models.Q(TGBL_KEY__regex=SHA256_PATTERN, TGBL_INVENTORY_FINGERPRINT__regex=SHA256_PATTERN),
                name="tgbl_input_sha256",
            ),
        ]


class TransferGraphPublication(models.Model):
    """Store one immutable staging request and its durable publication state."""

    class State(models.TextChoices):
        PENDING = "pending"
        PROCESSING = "processing"
        READY = "ready"
        PUBLISHED = "published"
        FAILED = "failed"
        SUPERSEDED = "superseded"

    TGPU_ID = models.BigAutoField(primary_key=True)
    TGPU_KEY = models.CharField(max_length=64, unique=True)
    TGPU_BASE = models.ForeignKey(
        TransferGraphRevision,
        on_delete=models.PROTECT,
        related_name="publication_requests",
        db_column="TGPU_BASE_ID",
    )
    TGPU_TARGET = models.ForeignKey(
        TransferGraphRevision,
        on_delete=models.PROTECT,
        related_name="publication_results",
        db_column="TGPU_TARGET_ID",
        null=True,
    )
    TGPU_BASE_NETWORK = models.CharField(max_length=64)
    TGPU_NETWORK = models.JSONField()
    TGPU_MUTATIONS = models.JSONField()
    TGPU_GRAPH = models.CharField(max_length=64)
    TGPU_PROFILE = models.CharField(max_length=64)
    TGPU_BUILD_EPOCH = models.PositiveBigIntegerField(default=0)
    TGPU_SOURCE = models.JSONField()
    TGPU_STATE = models.CharField(max_length=10, choices=State, default=State.PENDING)
    TGPU_TOKEN = models.UUIDField(null=True)
    TGPU_LEASE_UNTIL = models.DateTimeField(null=True)
    TGPU_DUE_AT = models.DateTimeField()
    TGPU_ATTEMPTS = models.PositiveSmallIntegerField(default=0)
    TGPU_PAIR_TOTAL = models.PositiveIntegerField(default=0)
    TGPU_PAIR_DONE = models.PositiveIntegerField(default=0)
    TGPU_PAIR_REUSED = models.PositiveIntegerField(null=True)
    TGPU_PAIR_CALCULATED = models.PositiveIntegerField(null=True)
    TGPU_ERROR = models.CharField(max_length=48, blank=True)
    TGPU_CREATED_AT = models.DateTimeField(auto_now_add=True)
    TGPU_UPDATED_AT = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "TRANSFER_GRAPH_PUBLICATION"
        constraints = [
            models.UniqueConstraint(
                models.Value(1),
                condition=models.Q(TGPU_STATE__in=["pending", "processing", "ready"]),
                name="tgpu_one_outstanding",
            ),
            models.CheckConstraint(
                condition=models.Q(TGPU_STATE__in=[
                    "pending", "processing", "ready", "published", "failed", "superseded",
                ]),
                name="tgpu_known_state",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(TGPU_STATE__in=["processing", "ready"], TGPU_TOKEN__isnull=False,
                             TGPU_LEASE_UNTIL__isnull=False)
                    | ~models.Q(TGPU_STATE="processing")
                    & models.Q(TGPU_TOKEN__isnull=True, TGPU_LEASE_UNTIL__isnull=True)
                ),
                name="tgpu_lease_shape",
            ),
            models.CheckConstraint(
                condition=(
                    ~models.Q(TGPU_STATE__in=["ready", "published"])
                    | models.Q(TGPU_TARGET__isnull=False, TGPU_PAIR_DONE=models.F("TGPU_PAIR_TOTAL"))
                ) & models.Q(TGPU_PAIR_DONE__lte=models.F("TGPU_PAIR_TOTAL")),
                name="tgpu_progress_shape",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    TGPU_KEY__regex=SHA256_PATTERN,
                    TGPU_BASE_NETWORK__regex=SHA256_PATTERN,
                    TGPU_GRAPH__regex=SHA256_PATTERN,
                    TGPU_PROFILE__regex=SHA256_PATTERN,
                ),
                name="tgpu_input_sha256",
            ),
        ]
