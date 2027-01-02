import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Platform, ScrollView } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { SafeAreaView } from "react-native-safe-area-context";
import ErrorState from "@/shared/components/ErrorState";
import ConfirmModal from "@/shared/components/modals/ConfirmModal";
import useMerchantPlusCheckout, {
  type StartOverResult,
} from "../../hooks/payments/useMerchantPlusCheckout";
import useMerchantPlusPaymentStatus from "../../hooks/payments/useMerchantPlusPaymentStatus";
import MerchantPlusPaymentState from "../../components/merchant-plus/MerchantPlusPaymentState";
import { parseMerchantPlusReturnOutcome } from "../../utils/merchantPlusReturn";
import { hasPaidMerchantPlus } from "../../utils/merchantPlusPayment";

/** Checks backend status after browser return, independently of its navigation hint. */
export default function MerchantPlusReturnScreen({
  outcome: _outcome,
}: {
  outcome: ReturnType<typeof parseMerchantPlusReturnOutcome>;
}) {
  const access = useMerchantPlusPaymentStatus();
  const checkout = useMerchantPlusCheckout();
  const [confirmingStartOver, setConfirmingStartOver] = useState(false);
  const [startOverResult, setStartOverResult] =
    useState<StartOverResult | null>(null);
  const startOverReference = access.status?.checkout_start_over_reference;
  const onReturnToPlus = () => router.replace("/(merchant)/merchant-plus");
  const onCheckAgain = () => {
    setStartOverResult(null);
    access.checkAgain();
  };
  const onConfirmStartOver = () => {
    if (!startOverReference) {
      setConfirmingStartOver(false);
      return;
    }
    checkout.startOver(startOverReference, (result) => {
      setConfirmingStartOver(false);
      if (result === "opened") {
        // Closing the new Maya page should show its own Continue action.
        onReturnToPlus();
      } else if (result === "checking") {
        onCheckAgain();
      } else {
        setStartOverResult(result);
      }
    });
  };
  useEffect(() => {
    if (Platform.OS === "ios")
      void WebBrowser.dismissBrowser().catch(() => undefined);
  }, []);
  return (
    <SafeAreaView
      edges={["left", "right", "bottom"]}
      className="flex-1 bg-surface"
    >
      <ScrollView
        contentContainerClassName="grow px-4 pb-10 pt-5"
        showsVerticalScrollIndicator={false}
      >
        {startOverResult === "failed" ? (
          <ErrorState
            title="Unable to start over"
            description="Please don’t pay again yet. Check your payment status first."
            primaryActionTitle="Check payment status"
            onPrimaryAction={onCheckAgain}
            secondaryActionTitle="Return to Merchant Plus"
            secondaryActionVariant="soft"
            onSecondaryAction={onReturnToPlus}
          />
        ) : (
          <MerchantPlusPaymentState
            status={access.status}
            error={access.error}
            exhausted={access.exhausted}
            returning
            startOverBlocked={startOverResult === "blocked"}
            onCheck={onCheckAgain}
            onStartOver={
              startOverReference
                ? () => setConfirmingStartOver(true)
                : undefined
            }
            onContinue={() =>
              router.replace(
                startOverResult !== "blocked" &&
                  (access.exhausted ||
                    (hasPaidMerchantPlus(access.status) && !access.error))
                  ? "/(merchant)/(tabs)/analytics"
                  : "/(merchant)/merchant-plus",
              )
            }
          />
        )}
      </ScrollView>
      <ConfirmModal
        visible={confirmingStartOver}
        icon="refresh"
        title="Start a new checkout?"
        message="We’ll cancel your old Maya checkout first. If it was already paid, we’ll activate Merchant Plus instead."
        cancelText="Go back"
        confirmText="Start over"
        isLoading={checkout.busy}
        loadingText="Checking with Maya…"
        onCancel={() => setConfirmingStartOver(false)}
        onConfirm={onConfirmStartOver}
      />
    </SafeAreaView>
  );
}
