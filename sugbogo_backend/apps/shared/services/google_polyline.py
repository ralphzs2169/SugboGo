"""Write the encoded polyline format that Google Maps clients read."""


def encode_polyline(points):
    """Encode (longitude, latitude) pairs."""
    encoded = []
    previous = (0, 0)
    for longitude, latitude in points:
        current = (round(latitude * 1e5), round(longitude * 1e5))
        for value, before in zip(current, previous, strict=True):
            delta = value - before
            number = ~(delta << 1) if delta < 0 else delta << 1
            while number >= 0x20:
                encoded.append(chr((0x20 | (number & 0x1F)) + 63))
                number >>= 5
            encoded.append(chr(number + 63))
        previous = current
    return "".join(encoded)
