from django.db import migrations


FORWARD = """
CREATE FUNCTION sugbogo_bind_graph_build() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'An incremental graph build request is immutable' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM "TRANSFER_GRAPH_REVISION"
        WHERE "TGRV_ID" = NEW."TGBL_BASE_ID" AND "TGRV_STATE" = 'sealed' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'An incremental graph build requires a sealed base' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM "TRANSFER_GRAPH_REVISION"
        WHERE "TGRV_ID" = NEW."TGBL_TARGET_ID" AND "TGRV_STATE" = 'building'
            AND "TGRV_LOGICAL_BYTE_VERSION" = 1 FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'An incremental graph build requires a native draft' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgbl_immutable BEFORE INSERT OR UPDATE OR DELETE ON "TRANSFER_GRAPH_BUILD"
    FOR EACH ROW EXECUTE FUNCTION sugbogo_bind_graph_build();

CREATE FUNCTION sugbogo_freeze_graph_build_inventory() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    revision_id bigint;
BEGIN
    IF TG_OP = 'DELETE' THEN
        revision_id := OLD."TGRV_ID";
    ELSE
        revision_id := NEW."TGRV_ID";
    END IF;
    IF EXISTS (SELECT 1 FROM "TRANSFER_GRAPH_BUILD" WHERE "TGBL_TARGET_ID" = revision_id) THEN
        RAISE EXCEPTION 'An incremental graph build inventory is pinned' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgvs_zz_build_inventory BEFORE INSERT OR DELETE ON "TRANSFER_GRAPH_ROUTE_SNAPSHOT"
    FOR EACH ROW EXECUTE FUNCTION sugbogo_freeze_graph_build_inventory();

CREATE FUNCTION sugbogo_check_current_graph_build() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    build_id bigint;
    base_id bigint;
BEGIN
    SELECT "TGBL_ID", "TGBL_BASE_ID" INTO build_id, base_id
        FROM "TRANSFER_GRAPH_BUILD" WHERE "TGBL_TARGET_ID" = NEW."TGRV_ID";
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;
    PERFORM 1 FROM "TRANSFER_GRAPH_REVISION" WHERE "TGRV_ID" = base_id FOR UPDATE;
    IF EXISTS (
        SELECT 1 FROM "TRANSFER_GRAPH_BUILD" WHERE "TGBL_BASE_ID" = base_id AND "TGBL_ID" > build_id
    ) THEN
        RAISE EXCEPTION 'A newer target inventory superseded this build' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgrv_current_build BEFORE UPDATE ON "TRANSFER_GRAPH_REVISION"
    FOR EACH ROW WHEN (NEW."TGRV_STATE" = 'sealed' AND OLD."TGRV_STATE" <> 'sealed')
    EXECUTE FUNCTION sugbogo_check_current_graph_build();
"""


REVERSE = """
DROP TRIGGER tgrv_current_build ON "TRANSFER_GRAPH_REVISION";
DROP TRIGGER tgvs_zz_build_inventory ON "TRANSFER_GRAPH_ROUTE_SNAPSHOT";
DROP TRIGGER tgbl_immutable ON "TRANSFER_GRAPH_BUILD";
DROP FUNCTION sugbogo_check_current_graph_build();
DROP FUNCTION sugbogo_freeze_graph_build_inventory();
DROP FUNCTION sugbogo_bind_graph_build();
"""


class Migration(migrations.Migration):
    dependencies = [
        ("transit", "0008_incremental_graph_build"),
    ]

    operations = [
        migrations.RunSQL(FORWARD, REVERSE),
    ]
