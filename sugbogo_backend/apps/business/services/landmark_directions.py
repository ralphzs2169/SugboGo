"""Keep each landmark's directions note when a request does not mention it."""


def _landmark_key(name, latitude, longitude, place_id):
    """Identify one landmark across saves, which recreate landmark rows."""
    if place_id:
        return ("place", place_id)
    return ("pin", name.strip().casefold(), round(latitude, 6), round(longitude, 6))


def saved_directions(landmarks, prefix):
    """Map saved landmark rows (BLMK or MLMK fields) to their directions notes."""
    return {
        _landmark_key(
            getattr(landmark, f"{prefix}_NAME"),
            getattr(landmark, f"{prefix}_POINT").y,
            getattr(landmark, f"{prefix}_POINT").x,
            getattr(landmark, f"{prefix}_PLACE_ID"),
        ): getattr(landmark, f"{prefix}_ACCESS_DIRECTIONS")
        for landmark in landmarks
    }


def resolve_directions(directions, clear, saved, name, latitude, longitude, place_id):
    """Return the note to store for one submitted landmark.

    Older app versions send an empty note for every landmark that is not the
    arrival landmark. An empty note therefore keeps the saved one, unless the
    merchant cleared it, which newer versions state explicitly.
    """
    directions = directions.strip()
    if directions or clear:
        return directions
    return saved.get(_landmark_key(name, latitude, longitude, place_id), "")
