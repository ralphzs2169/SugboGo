"""Plan and build one immutable, inactive transfer graph revision in bounded stages."""

from collections import Counter
from dataclasses import dataclass

from django.contrib.gis.geos import GEOSException
from django.db import DatabaseError, connection, transaction
from rest_framework.exceptions import NotFound, ValidationError

from apps.transit.services.development_connection_graph_service import digest
from apps.transit.services.native_transfer_graph_service import NativeTransferGraphService
from apps.transit.services.transfer_graph_artifact_service import _import_lock
from apps.transit.services.transfer_graph_inventory import GraphInventory
from apps.transit.services.transfer_graph_pair_compatibility_service import ArtifactPairVerifier
from apps.transit.services.transfer_graph_storage_service import (
    FINAL_PAIR_STATES,
    TransferGraphStorageService,
    discovery_fingerprint,
)
from apps.transit.transfer_graph_models import (
    TransferGraphBuild,
    TransferGraphPairCompatibility,
    TransferGraphPairResult,
    TransferGraphRevision,
)

CHANGE_TYPES = (
    "added",
    "geometry_modified",
    "route_code_modified",
    "removed",
    "metadata_only",
    "unchanged",
)
PAIR_ACTIONS = ("reuse", "verify", "generate", "recalculate", "exclude")


class SupersededGraphBuild(ValidationError):
    """An accepted build request already replaced these planned inputs."""


class GraphBuildError(ValueError):
    """Identify a failed pair while preserving the committed draft prefix for resume."""

    def __init__(
        self,
        revision_id,
        pair,
        error,
    ):
        super().__init__(f"Revision {revision_id} remains inactive. Pair {pair} failed: {error}")


@dataclass(frozen=True)
class PairWork:
    """Record one canonical target pair and any verified reuse receipt."""

    pair: tuple[int, int]
    action: str
    receipt_id: int | None = None


def classify_directions(
    source: GraphInventory,
    target: GraphInventory,
):
    """Distinguish discovery inputs from display-only changes in managed-ID order."""
    before = {item.variant_id: item for item in source.directions}
    after = {item.variant_id: item for item in target.directions}
    changes = {name: [] for name in CHANGE_TYPES}
    changes["added"] = sorted(after.keys() - before.keys())
    changes["removed"] = sorted(before.keys() - after.keys())
    for variant_id in sorted(before.keys() & after.keys()):
        old = before[variant_id]
        new = after[variant_id]
        if old.geometry_hex != new.geometry_hex:
            changes["geometry_modified"].append(variant_id)
        if old.route_code != new.route_code:
            changes["route_code_modified"].append(variant_id)
        if old.discovery_input == new.discovery_input:
            if old == new:
                changes["unchanged"].append(variant_id)
            else:
                changes["metadata_only"].append(variant_id)
    return changes


def _completed_pairs(revision):
    """Return only committed successful memberships to use as progress checkpoints."""
    pairs = revision.pair_memberships.filter(
        TGPR_ID__TGPR_STATE__in=FINAL_PAIR_STATES,
    ).values_list(
        "TGMP_LOW__TGVS_VARIANT_ID",
        "TGMP_HIGH__TGVS_VARIANT_ID",
    )
    return set(pairs)


class IncrementalTransferGraph:
    """Pin one requested inventory and reuse exact pair results under the current native profile."""

    def __init__(
        self,
        *,
        base_revision_id,
        target: GraphInventory,
        prepare_baseline=False,
        planning_epoch=None,
    ):
        """Read a sealed base and bind the planned inventory, including display metadata."""
        try:
            self.base = TransferGraphRevision.objects.get(pk=base_revision_id)
        except TransferGraphRevision.DoesNotExist as error:
            raise NotFound("The source graph revision does not exist.") from error
        if self.base.TGRV_STATE != TransferGraphRevision.State.SEALED:
            raise ValidationError("The source graph revision must be sealed.")
        self.source = GraphInventory.from_revision(self.base)
        if prepare_baseline and (
            self.base.TGRV_ARTIFACT_REVISION is None
            or target != self.source
        ):
            raise ValidationError("Baseline preparation requires the exact inventory of a sealed artifact import.")
        self.target = target
        self.fingerprint = discovery_fingerprint(logical_byte_budget=True)
        self.inventory_fingerprint = target.fingerprint
        self.key = digest([
            "incremental_graph_v1",
            self.base.pk,
            self.inventory_fingerprint,
            self.fingerprint,
        ])
        self.latest_at_planning = self._latest_request_id()
        if planning_epoch is not None:
            self.latest_at_planning = planning_epoch
        self.changes = classify_directions(self.source, target)
        self.expected_pairs = target.eligible_pairs()

    def _plan(self):
        """Classify target work using pair metadata only, with no discovery or writes."""
        endpoints = {
            item.variant_id: item.geometry_fingerprint
            for item in self.target.directions
        }
        variants = list(endpoints)
        endpoint_fingerprints = set(endpoints.values())
        pair_fields = (
            "TGPR_LOW_VARIANT_ID",
            "TGPR_HIGH_VARIANT_ID",
            "TGPR_LOW_FINGERPRINT",
            "TGPR_HIGH_FINGERPRINT",
        )
        base_rows = self.base.pair_memberships.values_list(*(f"TGPR_ID__{name}" for name in pair_fields))
        base_pairs = {
            (low, high): (low_fp, high_fp)
            for low, high, low_fp, high_fp in base_rows
        }
        native = {
            (low, high)
            for low, high, low_fp, high_fp in TransferGraphPairResult.objects.filter(
                TGPR_DISCOVERY_FINGERPRINT=self.fingerprint,
                TGPR_STATE__in=FINAL_PAIR_STATES,
                TGPR_LOW_VARIANT_ID__in=variants,
                TGPR_HIGH_VARIANT_ID__in=variants,
                TGPR_LOW_FINGERPRINT__in=endpoint_fingerprints,
                TGPR_HIGH_FINGERPRINT__in=endpoint_fingerprints,
            ).values_list(*pair_fields)
            if (low_fp, high_fp) == (endpoints[low], endpoints[high])
        }
        receipts = {}
        receipt_rows = TransferGraphPairCompatibility.objects.filter(
            TGPC_NATIVE_FINGERPRINT=self.fingerprint,
            TGPC_SOURCE__TGPR_ID__TGPR_LOW_VARIANT_ID__in=variants,
            TGPC_SOURCE__TGPR_ID__TGPR_HIGH_VARIANT_ID__in=variants,
            TGPC_SOURCE__TGPR_ID__TGPR_LOW_FINGERPRINT__in=endpoint_fingerprints,
            TGPC_SOURCE__TGPR_ID__TGPR_HIGH_FINGERPRINT__in=endpoint_fingerprints,
        ).order_by("TGPC_ID").values_list(
            "TGPC_ID", *(f"TGPC_SOURCE__TGPR_ID__{name}" for name in pair_fields),
        )
        for receipt, low, high, low_fp, high_fp in receipt_rows:
            if (low_fp, high_fp) == (endpoints[low], endpoints[high]):
                receipts.setdefault((low, high), receipt)

        work = []
        for pair in self.expected_pairs:
            low, high = pair
            if pair in receipts:
                work.append(PairWork(pair, "reuse", receipts[pair]))
            elif pair in native:
                work.append(PairWork(pair, "reuse"))
            elif (
                self.base.TGRV_ARTIFACT_REVISION is not None
                and base_pairs.get(pair) == (endpoints[low], endpoints[high])
            ):
                work.append(PairWork(pair, "verify"))
            elif pair in base_pairs:
                work.append(PairWork(pair, "recalculate"))
            else:
                work.append(PairWork(pair, "generate"))
        excluded = tuple(sorted(base_pairs.keys() - set(self.expected_pairs)))
        return work, excluded

    def _report(
        self,
        work,
        excluded,
    ):
        """Summarize the immutable inputs and current reusable, verification and calculation work."""
        counts = Counter(item.action for item in work)
        counts["exclude"] = len(excluded)
        return {
            "base_revision_id": self.base.pk,
            "build_key": self.key,
            "inventory_fingerprint": self.inventory_fingerprint,
            "discovery_fingerprint": self.fingerprint,
            "directions": len(self.target.directions),
            "eligible_pairs": len(work),
            "changes": self.changes,
            "pair_operations": {action: counts[action] for action in PAIR_ACTIONS},
            "excluded_pairs": excluded,
        }

    def preview(self):
        """Expose a read-only plan without invoking native discovery or producing receipts."""
        return {**self._report(*self._plan()), "status": "preview"}

    def _check_inputs(self):
        """Reject any change to the previously pinned inputs or discovery profile."""
        if self.target.fingerprint != self.inventory_fingerprint:
            raise ValidationError("The target inventory changed after planning.")
        if discovery_fingerprint(logical_byte_budget=True) != self.fingerprint:
            raise ValidationError("Discovery assumptions changed after planning. Plan a new build.")

    def _check_latest(self, request):
        """Fence drafts superseded by a newer request against the same sealed base."""
        if TransferGraphBuild.objects.filter(TGBL_BASE_id=self.base.pk, pk__gt=request.pk).exists():
            raise SupersededGraphBuild("A newer target inventory superseded this build.")

    def _latest_request_id(self):
        """Read the current request sequence for optimistic planning against this base."""
        latest = TransferGraphBuild.objects.filter(TGBL_BASE_id=self.base.pk).order_by(
            "-pk",
        ).values_list("pk", flat=True).first()
        return latest or 0

    @transaction.atomic
    def _start(
        self,
        verifier,
        check_owner,
    ):
        """Materialize the complete snapshot inventory and bind its immutable build key."""
        TransferGraphRevision.objects.select_for_update().get(pk=self.base.pk)
        if check_owner is not None:
            check_owner()
        existing = TransferGraphBuild.objects.select_related("TGBL_TARGET").filter(TGBL_KEY=self.key).first()
        if existing is not None:
            if existing.TGBL_TARGET.TGRV_STATE != TransferGraphRevision.State.BUILDING:
                raise ValidationError("The existing inactive draft cannot be resumed.")
            self._check_latest(existing)
            return existing
        if self._latest_request_id() != self.latest_at_planning:
            raise SupersededGraphBuild("A newer target inventory superseded this plan. Preview or plan again.")
        if verifier is not None:
            verifier.register_logical_ids()
        revision = TransferGraphStorageService.create_revision(logical_byte_budget=True)
        if revision.TGRV_DISCOVERY_FINGERPRINT != self.fingerprint:
            raise ValidationError("Discovery assumptions changed before creating the draft.")
        for item in self.target.directions:
            TransferGraphStorageService.add_snapshot(
                revision_id=revision.pk,
                variant_id=item.variant_id,
                route_id=item.route_id,
                route_code=item.route_code,
                geometry=item.geometry,
                origin_name=item.origin_name,
                destination_name=item.destination_name,
            )
        return TransferGraphBuild.objects.create(
            TGBL_BASE=self.base,
            TGBL_TARGET=revision,
            TGBL_KEY=self.key,
            TGBL_INVENTORY_FINGERPRINT=self.inventory_fingerprint,
        )

    def _execute_pair(
        self,
        revision_id,
        item,
        verifier,
    ):
        """Attach or compute one pair, using a complete replay as the native replacement if needed."""
        low, high = item.pair
        if item.receipt_id is not None:
            NativeTransferGraphService.link_verified_artifact_pair(
                revision_id=revision_id,
                receipt_id=item.receipt_id,
            )
            return "reuse"
        if item.action == "verify":
            proof, receipt = verifier.verify_and_record_pair(low, high)
            if receipt is not None:
                NativeTransferGraphService.link_verified_artifact_pair(
                    revision_id=revision_id,
                    receipt_id=receipt.pk,
                )
                return "verified"
            NativeTransferGraphService.store_replayed_pair(
                revision_id=revision_id,
                pair=item.pair,
                endpoint_fingerprints=proof.endpoint_fingerprints,
                computation_fingerprint=proof.native_fingerprint,
                calculation=proof.native_result,
            )
            return "replay_replaced"
        _, calculated = NativeTransferGraphService.store_pair(
            revision_id=revision_id,
            first_variant_id=low,
            second_variant_id=high,
            report_calculation=True,
        )
        if not calculated:
            return "reuse"
        if item.action == "reuse":
            return "recalculate"
        return item.action

    @transaction.atomic
    def _seal(
        self,
        request,
        check_input,
        check_owner,
    ):
        """Fence the last input check and defer the final eligibility checks to graph sealing."""
        self._check_inputs()
        if check_owner is not None:
            TransferGraphRevision.objects.select_for_update().get(pk=self.base.pk)
            check_owner()
        self._check_latest(request)
        if check_input is not None:
            check_input()
        if GraphInventory.from_revision(request.TGBL_TARGET).fingerprint != request.TGBL_INVENTORY_FINGERPRINT:
            raise ValidationError("The pinned target inventory changed before sealing.")
        TransferGraphStorageService.seal_revision(request.TGBL_TARGET_id)

    def build(
        self,
        *,
        artifact_directory=None,
        maximum_pairs=None,
        check_input=None,
        check_owner=None,
    ):
        """Build bounded pair transactions and return an inactive draft or sealed revision."""
        if connection.in_atomic_block or not connection.get_autocommit():
            raise ValidationError("Run an incremental build outside an enclosing transaction.")
        if maximum_pairs is not None and (type(maximum_pairs) is not int or maximum_pairs < 1):
            raise ValidationError("The maximum pair count must be positive.")
        with _import_lock(self.key, busy_message="This incremental graph build is already running."):
            self._check_inputs()
            if check_owner is not None:
                check_owner()
            if check_input is not None:
                check_input()
            work, excluded = self._plan()
            report = self._report(work, excluded)
            existing = TransferGraphBuild.objects.select_related("TGBL_TARGET").filter(TGBL_KEY=self.key).first()
            if existing is not None and existing.TGBL_TARGET.TGRV_STATE == TransferGraphRevision.State.SEALED:
                return {
                    **report,
                    "status": "sealed",
                    "revision_id": existing.TGBL_TARGET_id,
                    "resumed_pairs": len(work),
                    "completed_operations": {},
                    "pending": 0,
                }
            verifier = None
            if self.base.TGRV_ARTIFACT_REVISION is not None:
                if artifact_directory is None:
                    raise ValidationError("An artifact source is required to preserve and verify its logical directions.")
                if existing is not None:
                    self._check_latest(existing)
                verifier = ArtifactPairVerifier(
                    source_revision_id=self.base.pk,
                    directory=artifact_directory,
                )
            request = self._start(verifier, check_owner)
            completed = _completed_pairs(request.TGBL_TARGET)
            resumed_pairs = len(completed)
            outcomes = Counter()
            for item in work:
                if item.pair in completed:
                    continue
                if maximum_pairs is not None and sum(outcomes.values()) >= maximum_pairs:
                    break
                self._check_latest(request)
                if check_owner is not None:
                    check_owner()
                try:
                    outcome = self._execute_pair(request.TGBL_TARGET_id, item, verifier)
                except (DatabaseError, GEOSException, ValueError, ValidationError) as error:
                    raise GraphBuildError(request.TGBL_TARGET_id, item.pair, error) from error
                outcomes[outcome] += 1
                completed.add(item.pair)
            pending = len(work) - len(completed)
            if pending == 0:
                self._seal(request, check_input, check_owner)
            elif check_input is not None:
                check_input()
            return {
                **report,
                "status": "partial" if pending else "sealed",
                "revision_id": request.TGBL_TARGET_id,
                "resumed_pairs": resumed_pairs,
                "completed_operations": dict(outcomes),
                "pending": pending,
            }
