from django.db import migrations


GUARDS = """
CREATE FUNCTION sugbogo_guard_graph_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."TGRV_STATE" <> 'building' THEN
            RAISE EXCEPTION 'A graph revision starts in building state' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    IF OLD."TGRV_STATE" = 'sealed' THEN
        RAISE EXCEPTION 'A sealed graph revision is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    IF NEW."TGRV_DISCOVERY_FINGERPRINT" <> OLD."TGRV_DISCOVERY_FINGERPRINT" THEN
        RAISE EXCEPTION 'A revision discovery fingerprint is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW."TGRV_STATE" = 'sealed' AND (
        OLD."TGRV_STATE" <> 'building'
        OR EXISTS (
            SELECT 1
            FROM "TRANSFER_GRAPH_REVISION_PAIR" m
            JOIN "TRANSFER_GRAPH_PAIR_RESULT" p ON p."TGPR_ID" = m."TGPR_ID"
            WHERE m."TGRV_ID" = OLD."TGRV_ID" AND p."TGPR_STATE" NOT IN ('completed', 'empty')
        )
        OR (
            SELECT count(*) FROM "TRANSFER_GRAPH_REVISION_PAIR" m WHERE m."TGRV_ID" = OLD."TGRV_ID"
        ) <> (
            SELECT count(*)
            FROM "TRANSFER_GRAPH_ROUTE_SNAPSHOT" a
            JOIN "TRANSFER_GRAPH_ROUTE_SNAPSHOT" b
              ON b."TGRV_ID" = a."TGRV_ID" AND a."TGVS_VARIANT_ID" < b."TGVS_VARIANT_ID"
            WHERE a."TGRV_ID" = OLD."TGRV_ID"
              AND a."TGVS_ROUTE_CODE" <> b."TGVS_ROUTE_CODE"
              AND NOT ST_OrderingEquals(a."TGVS_GEOMETRY", b."TGVS_GEOMETRY")
        )
    ) THEN
        RAISE EXCEPTION 'A graph revision needs every eligible pair completed' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgrv_lifecycle BEFORE INSERT OR UPDATE OR DELETE ON "TRANSFER_GRAPH_REVISION"
FOR EACH ROW EXECUTE FUNCTION sugbogo_guard_graph_revision();

CREATE FUNCTION sugbogo_guard_graph_revision_child() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    revision_id bigint;
    revision_state text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'Graph snapshots and memberships are immutable' USING ERRCODE = '23514';
    END IF;
    revision_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."TGRV_ID" ELSE NEW."TGRV_ID" END;
    SELECT "TGRV_STATE" INTO revision_state
    FROM "TRANSFER_GRAPH_REVISION" WHERE "TGRV_ID" = revision_id FOR SHARE;
    IF revision_state IS DISTINCT FROM 'building' THEN
        RAISE EXCEPTION 'Graph inventory can only change while building' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgvs_revision_child BEFORE INSERT OR UPDATE OR DELETE ON "TRANSFER_GRAPH_ROUTE_SNAPSHOT"
FOR EACH ROW EXECUTE FUNCTION sugbogo_guard_graph_revision_child();

CREATE TRIGGER tgmp_revision_child BEFORE INSERT OR UPDATE OR DELETE ON "TRANSFER_GRAPH_REVISION_PAIR"
FOR EACH ROW EXECUTE FUNCTION sugbogo_guard_graph_revision_child();

CREATE FUNCTION sugbogo_check_graph_membership() RETURNS trigger LANGUAGE plpgsql AS $$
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
          AND r."TGRV_DISCOVERY_FINGERPRINT" = p."TGPR_DISCOVERY_FINGERPRINT"
          AND a."TGVS_ROUTE_CODE" <> b."TGVS_ROUTE_CODE"
          AND NOT ST_OrderingEquals(a."TGVS_GEOMETRY", b."TGVS_GEOMETRY")
    ) THEN
        RAISE EXCEPTION 'Graph membership does not match its eligible pair inputs' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgmp_compatible_inputs BEFORE INSERT ON "TRANSFER_GRAPH_REVISION_PAIR"
FOR EACH ROW EXECUTE FUNCTION sugbogo_check_graph_membership();

CREATE FUNCTION sugbogo_guard_graph_pair() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    summary_count integer;
    total_edges bigint;
    counts_match boolean;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."TGPR_STATE" <> 'pending' THEN
            RAISE EXCEPTION 'A pair result starts in pending state' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;
    IF OLD."TGPR_STATE" IN ('completed', 'empty') THEN
        RAISE EXCEPTION 'A successful pair result is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    IF ROW(NEW."TGPR_LOW_VARIANT_ID", NEW."TGPR_HIGH_VARIANT_ID", NEW."TGPR_LOW_FINGERPRINT",
           NEW."TGPR_HIGH_FINGERPRINT", NEW."TGPR_DISCOVERY_FINGERPRINT")
       IS DISTINCT FROM
       ROW(OLD."TGPR_LOW_VARIANT_ID", OLD."TGPR_HIGH_VARIANT_ID", OLD."TGPR_LOW_FINGERPRINT",
           OLD."TGPR_HIGH_FINGERPRINT", OLD."TGPR_DISCOVERY_FINGERPRINT") THEN
        RAISE EXCEPTION 'Pair inputs are immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW."TGPR_STATE" IN ('completed', 'empty') THEN
        SELECT count(*), sum(direction.actual), bool_and(direction.expected = direction.actual)
        INTO summary_count, total_edges, counts_match
        FROM (
            SELECT d."TGDR_CONNECTION_COUNT" AS expected, (
                SELECT count(*) FROM "TRANSFER_GRAPH_CONNECTION" c WHERE c."TGDR_ID" = d."TGDR_ID"
            ) AS actual
            FROM "TRANSFER_GRAPH_DIRECTION" d WHERE d."TGPR_ID" = OLD."TGPR_ID"
        ) AS direction;
        IF OLD."TGPR_STATE" NOT IN ('pending', 'processing')
           OR summary_count <> 2 OR NOT counts_match
           OR (NEW."TGPR_STATE" = 'empty') <> (total_edges = 0) THEN
            RAISE EXCEPTION 'Successful pair state requires both matching directed counts' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgpr_lifecycle BEFORE INSERT OR UPDATE OR DELETE ON "TRANSFER_GRAPH_PAIR_RESULT"
FOR EACH ROW EXECUTE FUNCTION sugbogo_guard_graph_pair();

CREATE FUNCTION sugbogo_guard_graph_direction() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    pair_id bigint;
    pair_state text;
BEGIN
    IF TG_OP = 'UPDATE' AND (
        NEW."TGPR_ID" <> OLD."TGPR_ID" OR NEW."TGDR_REVERSED" <> OLD."TGDR_REVERSED"
    ) THEN
        RAISE EXCEPTION 'Directed pair identity is immutable' USING ERRCODE = '23514';
    END IF;
    pair_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."TGPR_ID" ELSE NEW."TGPR_ID" END;
    SELECT "TGPR_STATE" INTO pair_state
    FROM "TRANSFER_GRAPH_PAIR_RESULT" WHERE "TGPR_ID" = pair_id FOR SHARE;
    IF pair_state IS NULL OR pair_state IN ('completed', 'empty') THEN
        RAISE EXCEPTION 'Successful pair summaries are immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgdr_pair_child BEFORE INSERT OR UPDATE OR DELETE ON "TRANSFER_GRAPH_DIRECTION"
FOR EACH ROW EXECUTE FUNCTION sugbogo_guard_graph_direction();

CREATE FUNCTION sugbogo_guard_graph_connections() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    pair_state text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'Transfer connection rows are immutable' USING ERRCODE = '23514';
    END IF;
    FOR pair_state IN
        SELECT p."TGPR_STATE"
        FROM "TRANSFER_GRAPH_PAIR_RESULT" p
        WHERE p."TGPR_ID" IN (
            SELECT d."TGPR_ID" FROM "TRANSFER_GRAPH_DIRECTION" d
            WHERE d."TGDR_ID" IN (SELECT "TGDR_ID" FROM changed_connections)
        )
        ORDER BY p."TGPR_ID"
        FOR SHARE OF p
    LOOP
        IF pair_state IN ('completed', 'empty') THEN
            RAISE EXCEPTION 'Successful pair connections are immutable' USING ERRCODE = '23514';
        END IF;
    END LOOP;
    RETURN NULL;
END;
$$;

CREATE TRIGGER tgco_pair_insert AFTER INSERT ON "TRANSFER_GRAPH_CONNECTION"
REFERENCING NEW TABLE AS changed_connections
FOR EACH STATEMENT EXECUTE FUNCTION sugbogo_guard_graph_connections();

CREATE TRIGGER tgco_pair_delete AFTER DELETE ON "TRANSFER_GRAPH_CONNECTION"
REFERENCING OLD TABLE AS changed_connections
FOR EACH STATEMENT EXECUTE FUNCTION sugbogo_guard_graph_connections();

CREATE TRIGGER tgco_immutable BEFORE UPDATE ON "TRANSFER_GRAPH_CONNECTION"
FOR EACH STATEMENT EXECUTE FUNCTION sugbogo_guard_graph_connections();

CREATE FUNCTION sugbogo_check_graph_pointer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "TRANSFER_GRAPH_REVISION"
        WHERE "TGRV_ID" = NEW."TGRV_ID" AND "TGRV_STATE" = 'sealed'
    ) THEN
        RAISE EXCEPTION 'The active graph pointer requires a sealed revision' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgar_sealed_revision BEFORE INSERT OR UPDATE ON "TRANSFER_GRAPH_ACTIVE_REVISION"
FOR EACH ROW EXECUTE FUNCTION sugbogo_check_graph_pointer();
"""

DROP_GUARDS = """
DROP TRIGGER tgar_sealed_revision ON "TRANSFER_GRAPH_ACTIVE_REVISION";
DROP TRIGGER tgco_immutable ON "TRANSFER_GRAPH_CONNECTION";
DROP TRIGGER tgco_pair_delete ON "TRANSFER_GRAPH_CONNECTION";
DROP TRIGGER tgco_pair_insert ON "TRANSFER_GRAPH_CONNECTION";
DROP TRIGGER tgdr_pair_child ON "TRANSFER_GRAPH_DIRECTION";
DROP TRIGGER tgpr_lifecycle ON "TRANSFER_GRAPH_PAIR_RESULT";
DROP TRIGGER tgmp_compatible_inputs ON "TRANSFER_GRAPH_REVISION_PAIR";
DROP TRIGGER tgmp_revision_child ON "TRANSFER_GRAPH_REVISION_PAIR";
DROP TRIGGER tgvs_revision_child ON "TRANSFER_GRAPH_ROUTE_SNAPSHOT";
DROP TRIGGER tgrv_lifecycle ON "TRANSFER_GRAPH_REVISION";
DROP FUNCTION sugbogo_check_graph_pointer();
DROP FUNCTION sugbogo_guard_graph_connections();
DROP FUNCTION sugbogo_guard_graph_direction();
DROP FUNCTION sugbogo_guard_graph_pair();
DROP FUNCTION sugbogo_check_graph_membership();
DROP FUNCTION sugbogo_guard_graph_revision_child();
DROP FUNCTION sugbogo_guard_graph_revision();
"""


class Migration(migrations.Migration):
    dependencies = [("transit", "0003_transfer_graph_storage")]

    operations = [migrations.RunSQL(sql=GUARDS, reverse_sql=DROP_GUARDS)]
