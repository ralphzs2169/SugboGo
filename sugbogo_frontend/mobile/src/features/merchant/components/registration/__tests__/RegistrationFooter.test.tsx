import { fireEvent, render } from "@testing-library/react-native";

import RegistrationFooter from "../RegistartionFooter";

const actions = {
  onBack: jest.fn(),
  onNext: jest.fn(),
  onSaveAndReview: jest.fn(),
};

it("shows pending changes and clears the indicator when saved or reverted", async () => {
  const screen = await render(
    <RegistrationFooter
      {...actions}
      currentStep={2}
      totalSteps={6}
      isResubmission={false}
      hasChanges
    />,
  );
  expect(screen.getByText("You have unsaved changes")).toBeTruthy();
  await fireEvent.press(screen.getByText("Save & Continue"));
  expect(actions.onNext).toHaveBeenCalledTimes(1);

  await screen.rerender(
    <RegistrationFooter
      {...actions}
      currentStep={2}
      totalSteps={6}
      isResubmission={false}
      hasChanges={false}
    />,
  );
  expect(screen.queryByText("You have unsaved changes")).toBeNull();
});

it("preserves the edit action while displaying the same draft indicator", async () => {
  const screen = await render(
    <RegistrationFooter
      {...actions}
      currentStep={2}
      totalSteps={6}
      isResubmission={false}
      isEditing
      hasChanges
    />,
  );
  expect(screen.getByText("You have unsaved changes")).toBeTruthy();
  await fireEvent.press(screen.getByText("Save & Review"));
  expect(actions.onSaveAndReview).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Back to Review")).toBeNull();
  await screen.rerender(
    <RegistrationFooter
      {...actions}
      currentStep={2}
      totalSteps={6}
      isResubmission={false}
      isEditing
    />,
  );
  expect(screen.queryByText("Save & Review")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Back to Review" }));
  expect(actions.onBack).toHaveBeenCalledTimes(1);
});

it("blocks final submission while review-visible work is unsaved", async () => {
  const screen = await render(
    <RegistrationFooter
      {...actions}
      currentStep={6}
      totalSteps={6}
      isResubmission={false}
      hasChanges
    />,
  );
  expect(
    screen.getByRole("button", { name: "Submit Application" }),
  ).toBeDisabled();
  await fireEvent.press(
    screen.getByRole("button", { name: "Submit Application" }),
  );
  expect(actions.onNext).not.toHaveBeenCalled();
});

it("holds back the next step until the current one is unblocked", async () => {
  const props = {
    ...actions,
    currentStep: 2,
    totalSteps: 6,
    isResubmission: false,
  };
  actions.onNext.mockClear();
  const screen = await render(<RegistrationFooter {...props} isStepBlocked />);
  expect(
    screen.getByRole("button", { name: "Save & Continue" }),
  ).toBeDisabled();
  expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();

  await screen.rerender(<RegistrationFooter {...props} />);
  await fireEvent.press(
    screen.getByRole("button", { name: "Save & Continue" }),
  );
  expect(actions.onNext).toHaveBeenCalledTimes(1);
});
