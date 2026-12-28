import { canManageUserStatus } from "../constants/userManagement.js";

export const CREATE_ADMIN_FIELDS = ["first_name", "last_name", "email"];

export function canCreateAdmin(actor) {
  return actor?.role === "super_admin";
}

export function canResendAdminInvitation(actor, targetUser) {
  return (
    canCreateAdmin(actor) &&
    targetUser?.role === "admin" &&
    targetUser?.status === "pending" &&
    targetUser?.invitation_resend_eligible === true
  );
}

/** Limits permanent removal to a Super Admin acting on another active or suspended Admin. */
export function canRemoveAdminAccess(actor, targetUser) {
  return (
    canCreateAdmin(actor) &&
    canManageUserStatus(actor, targetUser) &&
    targetUser.role === "admin" &&
    ["active", "suspended"].includes(targetUser.status)
  );
}

export function canCancelAdminInvitation(actor, targetUser) {
  return (
    canCreateAdmin(actor) &&
    targetUser?.role === "admin" &&
    targetUser?.status === "pending"
  );
}

/** Identifies an Admin who must accept a new invitation instead of signing straight in. */
export function isDisabledAdmin(user) {
  return user?.role === "admin" && user?.status === "disabled";
}

/** Explains why no seat is free, or returns null while the server can still accept an Admin. */
export function getAdminSeatsFullMessage(adminLimit) {
  if (!adminLimit || adminLimit.used < adminLimit.limit) {
    return null;
  }

  if (adminLimit.limit >= adminLimit.maximum) {
    return "All Admin seats are in use. Free a seat before adding an Admin.";
  }

  return "All Admin seats are in use. Free a seat or raise the limit before adding an Admin.";
}

/** Lists the limits the server accepts, from the seats in use up to the system maximum. */
export function getAdminLimitOptions({ minimum, maximum }) {
  return Array.from(
    { length: Math.max(0, maximum - minimum + 1) },
    (_, index) => minimum + index,
  );
}

export function validateCreateAdmin(values) {
  const errors = {};
  const firstName = values.first_name?.trim() ?? "";
  const lastName = values.last_name?.trim() ?? "";
  const email = values.email?.trim() ?? "";

  if (!firstName) {
    errors.first_name = "First name is required.";
  } else if (firstName.length > 50) {
    errors.first_name = "First name must not exceed 50 characters.";
  }

  if (!lastName) {
    errors.last_name = "Last name is required.";
  } else if (lastName.length > 50) {
    errors.last_name = "Last name must not exceed 50 characters.";
  }

  if (!email) {
    errors.email = "Email is required.";
  } else if (!email.includes("@") || !email.includes(".")) {
    errors.email = "Enter a valid email address.";
  }

  return errors;
}

export function buildCreateAdminPayload(values) {
  return {
    first_name: values.first_name.trim(),
    last_name: values.last_name.trim(),
    email: values.email.trim(),
  };
}

/** Describes a reactivation, including whether a restored Admin's invitation was delivered. */
export function getReactivationFeedback(result) {
  if (result?.data?.invitation_email_sent === undefined) {
    return { kind: "success", message: "User reactivated successfully." };
  }

  if (result.data.invitation_email_sent) {
    return {
      kind: "success",
      message: "Admin restored. A new invitation email was sent.",
    };
  }

  return {
    kind: "warning",
    message:
      "Admin restored, but the invitation email could not be sent. You can resend the invitation from the user's actions menu.",
  };
}

export function getCreateAdminFeedback(result) {
  if (result?.data?.invitation_email_sent) {
    return {
      kind: "success",
      message: "Admin created successfully. Invitation email sent.",
    };
  }

  return {
    kind: "warning",
    message:
      "Admin account created, but the invitation email could not be sent. You can resend the invitation from the user's actions menu.",
  };
}
