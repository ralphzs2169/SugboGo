from django.contrib.gis.geos import Point
from django.db import transaction
from rest_framework.exceptions import ValidationError

from apps.business.services.landmark_directions import (
    resolve_directions,
    saved_directions,
)
from apps.business.services.serviceable_boundary_service import (
    ServiceableBoundaryService,
)
from apps.merchant_application.models import (
    MerchantApplication,
    MerchantApplicationLandmark,
    MerchantApplicationLocation,
)
from apps.merchant_application.services.application_service import ApplicationService
from apps.shared.cebu_city_barangays import validate_barangay


class LocationService:
    STEP = 2

    @staticmethod
    def is_within_service_area(latitude, longitude):
        """Return whether coordinates are covered by an active boundary."""

        return ServiceableBoundaryService.is_serviceable(
            latitude,
            longitude,
        )

    @staticmethod
    def _validate_within_service_area(
        latitude,
        longitude,
        field_label="location",
    ):
        """Return a point or raise the established service-area error."""

        return ServiceableBoundaryService.validate_serviceable(
            latitude,
            longitude,
            field_label=field_label,
        )

    @staticmethod
    @transaction.atomic
    def save_location(application, validated_data):
        """
        Saves Step 2 registration data.

        Only submitted location fields are updated.
        Landmarks are replaced only when landmarks are included
        in the request.
        """

        application = MerchantApplication.objects.select_for_update().get(pk=application.pk)
        ApplicationService.validate_step_access(
            application,
            LocationService.STEP,
        )

        landmarks_data = validated_data.pop("landmarks", None)
        if landmarks_data is not None:
            arrival_count = sum(
                bool(item.get("MLMK_IS_ARRIVAL_POINT")) for item in landmarks_data
            )
            if arrival_count > 1:
                raise ValidationError({
                    "landmarks": "Choose only one arrival landmark.",
                })
            for item in landmarks_data:
                directions = item.get("MLMK_ACCESS_DIRECTIONS", "").strip()
                if item.get("MLMK_IS_ARRIVAL_POINT") and not directions:
                    raise ValidationError({
                        "landmarks": "Enter directions from the arrival landmark to your entrance.",
                    })
        latitude = validated_data.pop("latitude", None)
        longitude = validated_data.pop("longitude", None)

        location = getattr(application, "location", None)

        if landmarks_data is not None:
            # Notes lead to the entrance, so a moved pin starts without them.
            pin_moved = (
                location is None
                or location.MLOC_POINT is None
                or latitude not in (None, location.MLOC_POINT.y)
                or longitude not in (None, location.MLOC_POINT.x)
            )
            saved = {} if pin_moved else saved_directions(
                location.landmarks.all(), "MLMK",
            )
            for item in landmarks_data:
                item["MLMK_ACCESS_DIRECTIONS"] = resolve_directions(
                    item.get("MLMK_ACCESS_DIRECTIONS", ""),
                    item.pop("clear_directions", False),
                    saved,
                    item["MLMK_NAME"],
                    item["latitude"],
                    item["longitude"],
                    item.get("MLMK_PLACE_ID"),
                )

        if (
            location is not None
            and location.MLOC_POINT is not None
            and latitude is not None
            and longitude is not None
            and (latitude != location.MLOC_POINT.y or longitude != location.MLOC_POINT.x)
            and "MLOC_BARANGAY" not in validated_data
        ):
            raise ValidationError({"barangay": "Select the barangay again for the new pin."})

        try:
            validated_data["MLOC_BARANGAY"] = validate_barangay(
                validated_data.get("MLOC_BARANGAY", getattr(location, "MLOC_BARANGAY", "")),
            )
        except ValidationError as error:
            raise ValidationError({"barangay": error.detail}) from error

        if location is None:
            # First save requires a complete location point.
            if latitude is None or longitude is None:
                raise ValidationError({
                    "coordinates": "Latitude and longitude are required when creating a location."
                })

            point = LocationService._validate_within_service_area(
                latitude, longitude, field_label="coordinates"
            )

            location = MerchantApplicationLocation.objects.create(
                MAPP_ID=application,
                MLOC_POINT=point,
                **validated_data,
            )
        else:
            # Update only the location fields included in the request.
            update_fields = []

            for field, value in validated_data.items():
                setattr(location, field, value)
                update_fields.append(field)

            if latitude is not None and longitude is not None:
                point = LocationService._validate_within_service_area(
                    latitude, longitude, field_label="coordinates"
                )
                location.MLOC_POINT = point
                update_fields.append("MLOC_POINT")

            # Save only the fields included in the partial update.
            if update_fields:
                location.save(
                    update_fields=[
                        *update_fields,
                        "MLOC_UPDATED_AT",
                    ]
                )

        if landmarks_data is not None:
            # Validate every landmark's coordinates before touching the
            # database, so a bad landmark doesn't leave a partial delete
            # in place if it fails partway through.
            for landmark in landmarks_data:
                LocationService._validate_within_service_area(
                    landmark["latitude"],
                    landmark["longitude"],
                    field_label="landmarks",
                )

            # Replace landmarks only when the request explicitly updates them.
            MerchantApplicationLandmark.objects.filter(
                MLOC_ID=location
            ).delete()

            records = []

            for landmark in landmarks_data:
                landmark_latitude = landmark["latitude"]
                landmark_longitude = landmark["longitude"]

                landmark_fields = {
                    key: value
                    for key, value in landmark.items()
                    if key not in {"latitude", "longitude"}
                }

                records.append(
                    MerchantApplicationLandmark(
                        MLOC_ID=location,
                        MLMK_POINT=Point(
                            x=landmark_longitude,
                            y=landmark_latitude,
                            srid=4326,
                        ),
                        **landmark_fields,
                    )
                )

            if records:
                MerchantApplicationLandmark.objects.bulk_create(records)

        ApplicationService.mark_section_updated(
            application,
            "MAPP_LOCATION_UPDATED_AT",
        )
        ApplicationService.mark_step_completed(application, LocationService.STEP)

        return location

    @staticmethod
    def _is_step_complete(location):
        """Return whether the persisted location satisfies Step 2 requirements."""

        if location.MLOC_POINT is None:
            return False

        required_fields = (
            location.MLOC_PROVINCE,
            location.MLOC_CITY,
            location.MLOC_BARANGAY,
            location.MLOC_STREET_ADDRESS,
        )

        return all(required_fields)
