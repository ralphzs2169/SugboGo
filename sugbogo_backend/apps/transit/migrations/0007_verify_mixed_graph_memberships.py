from django.db import migrations


MEMBERSHIP_FUNCTION = """
CREATE OR REPLACE FUNCTION sugbogo_check_graph_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM "TRANSFER_GRAPH_ROUTE_SNAPSHOT" a
        JOIN "TRANSFER_GRAPH_ROUTE_SNAPSHOT" b ON b."TGRV_ID" = a."TGRV_ID"
        JOIN "TRANSFER_GRAPH_REVISION" r ON r."TGRV_ID" = a."TGRV_ID"
        JOIN "TRANSFER_GRAPH_PAIR_RESULT" p ON p."TGPR_ID" = NEW."TGPR_ID"
        WHERE a."TGRV_ID" = NEW."TGRV_ID"
          AND a."TGVS_ID" = NEW."TGMP_LOW_ID" AND b."TGVS_ID" = NEW."TGMP_HIGH_ID"
          AND a."TGVS_VARIANT_ID" = p."TGPR_LOW_VARIANT_ID"
          AND b."TGVS_VARIANT_ID" = p."TGPR_HIGH_VARIANT_ID"
          AND a."TGVS_GEOMETRY_FINGERPRINT" = p."TGPR_LOW_FINGERPRINT"
          AND b."TGVS_GEOMETRY_FINGERPRINT" = p."TGPR_HIGH_FINGERPRINT"
          {fingerprint_check}
          AND a."TGVS_ROUTE_CODE" <> b."TGVS_ROUTE_CODE"
          AND NOT ST_OrderingEquals(a."TGVS_GEOMETRY", b."TGVS_GEOMETRY")
    ) THEN
        RAISE EXCEPTION 'Graph membership does not match its eligible pair inputs' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
"""

ORIGINAL_FINGERPRINT_CHECK = 'AND r."TGRV_DISCOVERY_FINGERPRINT" = p."TGPR_DISCOVERY_FINGERPRINT"'
VERIFIED_FINGERPRINT_CHECK = """
          AND (r."TGRV_LOGICAL_BYTE_VERSION" IS NULL OR (
              NEW."TGMP_ARTIFACT_FORWARD_BYTES" IS NOT NULL
              AND NEW."TGMP_ARTIFACT_REVERSE_BYTES" IS NOT NULL
          ))
          AND (
              r."TGRV_DISCOVERY_FINGERPRINT" = p."TGPR_DISCOVERY_FINGERPRINT"
              OR (r."TGRV_LOGICAL_BYTE_VERSION" = 1 AND EXISTS (
                  SELECT 1
                  FROM "TRANSFER_GRAPH_PAIR_COMPATIBILITY" receipt
                  JOIN "TRANSFER_GRAPH_REVISION_PAIR" source ON source."TGMP_ID" = receipt."TGPC_SOURCE_ID"
                  JOIN "TRANSFER_GRAPH_ROUTE_SNAPSHOT" source_low ON source_low."TGVS_ID" = source."TGMP_LOW_ID"
                  JOIN "TRANSFER_GRAPH_ROUTE_SNAPSHOT" source_high ON source_high."TGVS_ID" = source."TGMP_HIGH_ID"
                  WHERE source."TGPR_ID" = p."TGPR_ID"
                    AND receipt."TGPC_NATIVE_FINGERPRINT" = r."TGRV_DISCOVERY_FINGERPRINT"
                    AND source."TGMP_ARTIFACT_FORWARD_BYTES" = NEW."TGMP_ARTIFACT_FORWARD_BYTES"
                    AND source."TGMP_ARTIFACT_REVERSE_BYTES" = NEW."TGMP_ARTIFACT_REVERSE_BYTES"
                    AND source_low."TGVS_ROUTE_CODE" = a."TGVS_ROUTE_CODE"
                    AND source_high."TGVS_ROUTE_CODE" = b."TGVS_ROUTE_CODE"
                    AND ST_AsEWKB(source_low."TGVS_GEOMETRY") = ST_AsEWKB(a."TGVS_GEOMETRY")
                    AND ST_AsEWKB(source_high."TGVS_GEOMETRY") = ST_AsEWKB(b."TGVS_GEOMETRY")
              ))
          )
"""

INSTALL_GUARDS = """
CREATE FUNCTION sugbogo_guard_graph_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Graph compatibility evidence and logical identities are immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER tgld_immutable BEFORE UPDATE OR DELETE ON "TRANSFER_GRAPH_LOGICAL_DIRECTION"
FOR EACH ROW EXECUTE FUNCTION sugbogo_guard_graph_evidence();

CREATE TRIGGER tgpc_immutable BEFORE UPDATE OR DELETE ON "TRANSFER_GRAPH_PAIR_COMPATIBILITY"
FOR EACH ROW EXECUTE FUNCTION sugbogo_guard_graph_evidence();

CREATE FUNCTION sugbogo_check_graph_compatibility_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM "TRANSFER_GRAPH_REVISION_PAIR" m
        JOIN "TRANSFER_GRAPH_REVISION" r ON r."TGRV_ID" = m."TGRV_ID"
        JOIN "TRANSFER_GRAPH_PAIR_RESULT" p ON p."TGPR_ID" = m."TGPR_ID"
        JOIN "TRANSFER_GRAPH_LOGICAL_DIRECTION" lo ON lo."TGLD_VARIANT_ID" = p."TGPR_LOW_VARIANT_ID"
        JOIN "TRANSFER_GRAPH_LOGICAL_DIRECTION" hi ON hi."TGLD_VARIANT_ID" = p."TGPR_HIGH_VARIANT_ID"
        WHERE m."TGMP_ID" = NEW."TGPC_SOURCE_ID"
          AND r."TGRV_STATE" = 'sealed' AND r."TGRV_ARTIFACT_IMPORT_KEY" IS NOT NULL
          AND r."TGRV_DISCOVERY_FINGERPRINT" = p."TGPR_DISCOVERY_FINGERPRINT"
          AND p."TGPR_STATE" IN ('completed', 'empty')
          AND p."TGPR_DISCOVERY_FINGERPRINT" <> NEW."TGPC_NATIVE_FINGERPRINT"
          AND lo."TGLD_ID" = NEW."TGPC_LOW_LOGICAL_ID" AND hi."TGLD_ID" = NEW."TGPC_HIGH_LOGICAL_ID"
          AND m."TGMP_ARTIFACT_FORWARD_BYTES" IS NOT NULL AND m."TGMP_ARTIFACT_REVERSE_BYTES" IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Compatibility receipt requires sealed artifact inputs and their logical IDs'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgpc_verified_source BEFORE INSERT ON "TRANSFER_GRAPH_PAIR_COMPATIBILITY"
FOR EACH ROW EXECUTE FUNCTION sugbogo_check_graph_compatibility_receipt();

CREATE FUNCTION sugbogo_check_graph_logical_budget() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."TGRV_LOGICAL_BYTE_VERSION" IS DISTINCT FROM OLD."TGRV_LOGICAL_BYTE_VERSION" THEN
        RAISE EXCEPTION 'The graph logical byte version is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW."TGRV_LOGICAL_BYTE_VERSION" = 1 AND NEW."TGRV_STATE" = 'sealed' AND (
        EXISTS (
            SELECT 1
            FROM "TRANSFER_GRAPH_ROUTE_SNAPSHOT" s
            LEFT JOIN "TRANSFER_GRAPH_LOGICAL_DIRECTION" identity
              ON identity."TGLD_VARIANT_ID" = s."TGVS_VARIANT_ID"
            WHERE s."TGRV_ID" = NEW."TGRV_ID" AND identity."TGLD_ID" IS NULL
        ) OR EXISTS (
            SELECT 1
            FROM "TRANSFER_GRAPH_REVISION_PAIR" m
            JOIN "TRANSFER_GRAPH_PAIR_RESULT" p ON p."TGPR_ID" = m."TGPR_ID"
            JOIN "TRANSFER_GRAPH_DIRECTION" d ON d."TGPR_ID" = p."TGPR_ID"
            CROSS JOIN LATERAL (SELECT CASE WHEN d."TGDR_REVERSED"
                THEN m."TGMP_ARTIFACT_REVERSE_BYTES" ELSE m."TGMP_ARTIFACT_FORWARD_BYTES" END AS cost) bytes
            WHERE m."TGRV_ID" = NEW."TGRV_ID" AND (
                bytes.cost IS NULL
                OR (bytes.cost = 0) <> (d."TGDR_CONNECTION_COUNT" = 0)
                OR (
                    p."TGPR_DISCOVERY_FINGERPRINT" = NEW."TGRV_DISCOVERY_FINGERPRINT"
                    AND bytes.cost <> d."TGDR_BYTE_COUNT"
                )
            )
        )
    ) THEN
        RAISE EXCEPTION 'Every direction needs a verified logical ID and byte cost' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgrv_logical_budget BEFORE UPDATE ON "TRANSFER_GRAPH_REVISION"
FOR EACH ROW EXECUTE FUNCTION sugbogo_check_graph_logical_budget();
"""

DROP_GUARDS = """
DROP TRIGGER tgrv_logical_budget ON "TRANSFER_GRAPH_REVISION";
DROP TRIGGER tgpc_verified_source ON "TRANSFER_GRAPH_PAIR_COMPATIBILITY";
DROP TRIGGER tgpc_immutable ON "TRANSFER_GRAPH_PAIR_COMPATIBILITY";
DROP TRIGGER tgld_immutable ON "TRANSFER_GRAPH_LOGICAL_DIRECTION";
DROP FUNCTION sugbogo_check_graph_logical_budget();
DROP FUNCTION sugbogo_check_graph_compatibility_receipt();
DROP FUNCTION sugbogo_guard_graph_evidence();
"""


class Migration(migrations.Migration):
    dependencies = [("transit", "0006_mixed_graph_logical_budget")]

    operations = [
        migrations.RunSQL(
            sql=INSTALL_GUARDS + MEMBERSHIP_FUNCTION.format(fingerprint_check=VERIFIED_FINGERPRINT_CHECK),
            reverse_sql=MEMBERSHIP_FUNCTION.format(fingerprint_check=ORIGINAL_FINGERPRINT_CHECK) + DROP_GUARDS,
        ),
    ]
