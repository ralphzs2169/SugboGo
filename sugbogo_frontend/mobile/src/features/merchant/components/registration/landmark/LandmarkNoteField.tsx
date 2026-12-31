import { BottomSheetTextInput } from "@gorhom/bottom-sheet";
import { Pressable, View } from "react-native";

import {
  LANDMARK_NOTE_PROMPTS,
  MAX_LANDMARK_NOTE_LENGTH,
  addNoteStarter,
} from "@/features/merchant/utils/landmarkNote.utils";
import AppText from "@/shared/components/AppText";
import FormTextArea from "@/shared/components/form/FormTextArea";
import type { BusinessLandmark } from "@/shared/types/BusinessLocation.types";

type LandmarkNoteFieldProps = {
  landmark: BusinessLandmark;
  onChange: (directions: string) => void;
  disabled?: boolean;
  error?: string;
};

/** Lets a merchant write how to walk from one landmark to the entrance. */
export default function LandmarkNoteField({
  landmark,
  onChange,
  disabled = false,
  error,
}: LandmarkNoteFieldProps) {
  const note = landmark.access_directions ?? "";

  return (
    <View className="mt-4">
      <FormTextArea
        label={
          landmark.is_arrival_point
            ? "How do visitors walk from here?"
            : "How do visitors walk from here? (optional)"
        }
        accessibilityLabel={`Directions from ${landmark.name}`}
        placeholder="Example: Facing the church, take the alley on the left. Look for the green gate."
        value={note}
        required={Boolean(landmark.is_arrival_point)}
        maxLength={MAX_LANDMARK_NOTE_LENGTH}
        editable={!disabled}
        error={error}
        onChangeText={onChange}
        InputComponent={BottomSheetTextInput}
      />

      {/* Prompts start a sentence without replacing what is typed */}
      <View className="flex-row flex-wrap gap-2">
        {LANDMARK_NOTE_PROMPTS.map(({ label, starter }) => (
          <Pressable
            key={label}
            onPress={() => onChange(addNoteStarter(note, starter))}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={`${label}, ${landmark.name}`}
            accessibilityHint={`Adds "${starter.trim()}" to your directions.`}
            accessibilityState={{ disabled }}
            className="min-h-11 cursor-pointer justify-center rounded-full border border-border-primary bg-surface px-3 active:opacity-70 disabled:opacity-40"
          >
            <AppText className="text-xs text-text-primary">{label}</AppText>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
