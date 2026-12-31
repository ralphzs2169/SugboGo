import Button from "@/shared/components/Button";
import AppText from "@/shared/components/AppText";
import { theme } from "@/constants/theme";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { View } from "react-native";
type RegistrationFooterProps = {
  currentStep: number;
  totalSteps: number;
  onBack: () => void;
  onNext: () => void;
  onSaveAndReview: () => void;
  isSubmitting?: boolean;
  isEditing?: boolean;
  isResubmission: boolean;
  canResubmit?: boolean;
  hasChanges?: boolean;
  /** Whether the step still needs its first action before it can be saved. */
  isStepBlocked?: boolean;
};

/**
 * Renders the navigation actions for the merchant registration flow.
 *
 * The footer supports three states:
 * - Normal registration: Back + Continue
 * - First step: Continue only
 * - Editing from Review: Back to Review until changes require saving
 *
 * The final Review step hides Back because merchants can navigate to a
 * specific section through the review screen's edit actions instead.
 */
export default function RegistrationFooter({
  currentStep,
  totalSteps,
  onBack,
  onNext,
  onSaveAndReview,
  isSubmitting = false,
  isEditing = false,
  isResubmission,
  canResubmit = true,
  hasChanges = false,
  isStepBlocked = false,
}: RegistrationFooterProps) {
  const isFirstStep = currentStep === 1;
  const isLastStep = currentStep === totalSteps;
  const unsavedIndicator = hasChanges ? (
    <View
      className="mb-2 flex-row items-center justify-center"
      accessibilityLiveRegion="polite"
    >
      <MaterialCommunityIcons
        name="circle-small"
        size={18}
        color={theme.extends.colors.brand}
      />
      <AppText className="text-xs text-text-secondary">
        You have unsaved changes
      </AppText>
    </View>
  ) : null;

  /*
   * When editing an existing section, the footer intentionally replaces
   * normal step navigation with one action based on whether changes need saving.
   */
  if (isEditing) {
    return (
      <View
        className={`border-t border-border-primary bg-surface px-6 pb-5 ${hasChanges ? "pt-2" : "pt-5"}`}
      >
        {unsavedIndicator}
        <Button
          title={hasChanges ? "Save & Review" : "Back to Review"}
          variant={hasChanges ? "primary" : "soft"}
          rounded="full"
          loading={isSubmitting}
          disabled={isSubmitting}
          onPress={hasChanges ? onSaveAndReview : onBack}
        />
      </View>
    );
  }

  const primaryButtonTitle = isLastStep
    ? isResubmission
      ? "Resubmit Application"
      : "Submit Application"
    : "Save & Continue";

  return (
    <View
      className={`border-t border-border-primary bg-surface px-6 pb-5 ${hasChanges ? "pt-2" : "pt-5"}`}
    >
      {unsavedIndicator}
      <View className="flex-row gap-3">
        {!isFirstStep && !isLastStep && (
          <Button
            title="Back"
            variant="soft"
            rounded="full"
            className="flex-[0.8]"
            disabled={isSubmitting}
            onPress={onBack}
          />
        )}

        <Button
          title={primaryButtonTitle}
          // Leaves the emphasis on the action that unblocks the step.
          variant={isStepBlocked ? "muted" : "primary"}
          rounded="full"
          className={!isFirstStep && !isLastStep ? "flex-[1.2]" : "flex-1"}
          loading={isSubmitting}
          disabled={
            isSubmitting ||
            isStepBlocked ||
            (isLastStep && (hasChanges || !canResubmit))
          }
          onPress={onNext}
        />
      </View>
    </View>
  );
}
