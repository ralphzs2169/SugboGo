/** Shows one landmark's directions note, or nothing when it has none. */
export default function LandmarkNote({ landmark, className = "text-sm" }) {
  const note = landmark.access_directions?.trim();
  if (!note && !landmark.is_arrival_point) return null;

  return (
    <div className={`mt-1 text-text-secondary ${className}`}>
      <p className="font-medium text-text-primary">
        {landmark.is_arrival_point ? "Arrival landmark" : "Directions"}
      </p>
      {note && (
        <p className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {note}
        </p>
      )}
    </div>
  );
}
