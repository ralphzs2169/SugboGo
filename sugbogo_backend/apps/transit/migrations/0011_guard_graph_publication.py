from django.db import migrations


FORWARD = """
CREATE FUNCTION sugbogo_guard_graph_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Graph publication history is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF OLD."TGPU_STATE" IN ('published', 'superseded') OR
           ROW(OLD."TGPU_KEY", OLD."TGPU_BASE_ID", OLD."TGPU_BASE_NETWORK", OLD."TGPU_NETWORK",
               OLD."TGPU_MUTATIONS", OLD."TGPU_GRAPH", OLD."TGPU_PROFILE", OLD."TGPU_BUILD_EPOCH",
               OLD."TGPU_SOURCE", OLD."TGPU_CREATED_AT")
           IS DISTINCT FROM
           ROW(NEW."TGPU_KEY", NEW."TGPU_BASE_ID", NEW."TGPU_BASE_NETWORK", NEW."TGPU_NETWORK",
               NEW."TGPU_MUTATIONS", NEW."TGPU_GRAPH", NEW."TGPU_PROFILE", NEW."TGPU_BUILD_EPOCH",
               NEW."TGPU_SOURCE", NEW."TGPU_CREATED_AT") OR
           (OLD."TGPU_TARGET_ID" IS NOT NULL AND OLD."TGPU_TARGET_ID" IS DISTINCT FROM NEW."TGPU_TARGET_ID") THEN
            RAISE EXCEPTION 'Graph publication inputs and final decisions are immutable' USING ERRCODE = '23514';
        END IF;
    END IF;
    IF NEW."TGPU_TARGET_ID" IS NOT NULL AND NEW."TGPU_TARGET_ID" <> NEW."TGPU_BASE_ID" AND NOT EXISTS (
        SELECT 1 FROM "TRANSFER_GRAPH_BUILD" b JOIN "TRANSFER_GRAPH_REVISION" r
            ON b."TGBL_TARGET_ID" = r."TGRV_ID"
        WHERE b."TGBL_TARGET_ID" = NEW."TGPU_TARGET_ID" AND b."TGBL_BASE_ID" = NEW."TGPU_BASE_ID"
            AND b."TGBL_INVENTORY_FINGERPRINT" = NEW."TGPU_GRAPH"
            AND r."TGRV_DISCOVERY_FINGERPRINT" = NEW."TGPU_PROFILE"
    ) THEN
        RAISE EXCEPTION 'A publication target must belong to its staged build' USING ERRCODE = '23514';
    END IF;
    IF NEW."TGPU_STATE" IN ('ready', 'published') AND NOT EXISTS (
        SELECT 1 FROM "TRANSFER_GRAPH_REVISION" r
        WHERE r."TGRV_ID" = NEW."TGPU_TARGET_ID" AND r."TGRV_STATE" = 'sealed'
    ) THEN
        RAISE EXCEPTION 'Publication requires a sealed graph target' USING ERRCODE = '23514';
    END IF;
    IF NEW."TGPU_STATE" = 'published' AND NOT EXISTS (
        SELECT 1 FROM "TRANSFER_GRAPH_ACTIVE_REVISION" p
        WHERE p."TGAR_ID" = 1 AND p."TGRV_ID" = NEW."TGPU_TARGET_ID"
    ) THEN
        RAISE EXCEPTION 'Publication must finish with its graph active' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER tgpu_immutable BEFORE INSERT OR UPDATE OR DELETE ON "TRANSFER_GRAPH_PUBLICATION"
    FOR EACH ROW EXECUTE FUNCTION sugbogo_guard_graph_publication();
"""


REVERSE = """
DROP TRIGGER tgpu_immutable ON "TRANSFER_GRAPH_PUBLICATION";
DROP FUNCTION sugbogo_guard_graph_publication();
"""


class Migration(migrations.Migration):
    dependencies = [
        ("transit", "0010_durable_graph_publication"),
    ]

    operations = [
        migrations.RunSQL(FORWARD, REVERSE),
    ]
