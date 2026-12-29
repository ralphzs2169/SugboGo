import ApplicationReviewField from "./ApplicationReviewField";
import ApplicationReviewSection from "./ApplicationReviewSection";
import EmailVerifiedBadge from "../../../components/EmailVerifiedBadge";
import SpecialtyTagChip from "@/shared/components/SpecialtyTagChip";
import ApplicationReviewFeedback from "./ApplicationReviewFeedback";
import ApplicationReviewChangeStatus from "./ApplicationReviewChangeStatus";
import { Store } from "lucide-react";

import { CLUSTER_ICONS } from "../../../cluster-category/constants/clusterIcons";

const representativeRoleLabels = {
  owner: "Owner",
  manager: "Manager",
  authorized_representative: "Authorized Representative",
  other: "Other",
};

/**
 * Displays the business identity information submitted by the merchant.
 *
 * Groups business details, representative information, classification,
 * and specialty tags into a single reviewable section.
 */
export default function BusinessIdentityReview({
  identity,
  feedback,
  isChangedSinceLastReview = false,
  isResubmission,
}) {
  if (!identity) {
    return (
      <ApplicationReviewSection title="Business Identity">
        <p className="text-sm text-text-secondary">
          No business identity information was submitted.
        </p>
      </ApplicationReviewSection>
    );
  }

  const clusterIcon = CLUSTER_ICONS.find(
    (icon) => icon.value === identity.business_cluster_icon,
  );

  const ClusterIcon = clusterIcon?.icon;

  return (
    <ApplicationReviewSection
      icon={Store}
      title="Business Identity"
      information="The business information and classification submitted by the merchant."
    >
      <ApplicationReviewChangeStatus
        feedback={feedback}
        isChangedSinceLastReview={isChangedSinceLastReview}
        isResubmission={isResubmission}
      />

      <ApplicationReviewFeedback
        feedback={feedback}
        isResubmission={isResubmission}
      />

      {/* Business information */}
      <dl className="grid grid-cols-1 gap-y-5 md:grid-cols-3">
        <ApplicationReviewField
          label="Business Name"
          value={identity.business_name}
          className="md:pr-6"
          isBusinessName={true}
        />

        <ApplicationReviewField
          label="Contact Number"
          value={identity.contact_number}
          className="md:border-l md:border-stroke md:px-6"
        />

        <ApplicationReviewField
          label="Business Email"
          value={
            identity.business_email && (
              <span className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {identity.business_email}
                </span>
                <EmailVerifiedBadge verified={identity.business_email_verified} />
              </span>
            )
          }
          className="md:border-l md:border-stroke md:pl-6"
        />

        <ApplicationReviewField
          label="Business Description"
          value={identity.business_description}
          className="border-t border-stroke pt-4 md:col-span-3"
        />

        <ApplicationReviewField
          label="Website"
          value={identity.website}
          className="border-t border-stroke pt-4 md:col-span-3"
        />
      </dl>

      {/* Representative information */}
      <div className="mt-6 border-t border-stroke pt-5">
        <h3 className="text-sm font-semibold text-text-primary">
          Representative
        </h3>

        <dl className="mt-4 grid grid-cols-1 gap-y-5 md:grid-cols-2">
          <ApplicationReviewField
            label="Representative Name"
            value={identity.representative_name}
            className="md:pr-6"
          />

          <ApplicationReviewField
            label="Representative Role"
            className="md:border-l md:border-stroke md:pl-6"
            value={
              representativeRoleLabels[identity.representative_role] ??
              identity.representative_role ??
              "—"
            }
          />
        </dl>
      </div>

      {/* Business classification */}
      <div className="mt-6 border-t border-stroke pt-5">
        <h3 className="text-sm font-semibold text-text-primary">
          Business Classification
        </h3>

        <dl className="mt-4 grid grid-cols-1 gap-y-5 md:grid-cols-3">
          <div className="min-w-0 md:pr-6">
            <dt className="text-xs font-medium uppercase tracking-wide text-text-secondary">
              Cluster
            </dt>

            <dd className="mt-2 flex items-center gap-2">
              {ClusterIcon && (
                <div className="flex shrink-0 items-center justify-center text-text-secondary">
                  <ClusterIcon aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
                </div>
              )}

              <span className="min-w-0 break-words text-sm text-text-primary">
                {identity.business_cluster_name || "—"}
              </span>
            </dd>
          </div>

          <ApplicationReviewField
            label="Category"
            value={identity.business_category_name}
            className="md:border-l md:border-stroke md:px-6"
          />

          <div className="min-w-0 md:border-l md:border-stroke md:pl-6">
            <dt className="text-xs font-medium uppercase tracking-wide text-text-secondary">
              Specialty Tags
            </dt>

            <dd className="mt-2 flex flex-wrap gap-2">
              {identity.specialty_tags?.length ? (
                identity.specialty_tags.map((tag) => (
                  <SpecialtyTagChip key={tag.id} tag={tag} showIcon />
                ))
              ) : (
                <span className="text-sm text-text-secondary">
                  No specialty tags provided.
                </span>
              )}
            </dd>
          </div>
        </dl>
      </div>
    </ApplicationReviewSection>
  );
}
