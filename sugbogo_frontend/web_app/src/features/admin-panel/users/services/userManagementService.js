import apiClient from "@/shared/api/apiClient";

const BASE_URL = "/admin/users/";

export async function fetchUsers(params = {}) {
  const response = await apiClient.get(BASE_URL, {
    params,
  });

  return response.data.data;
}

export async function fetchUser(userId) {
  const response = await apiClient.get(`${BASE_URL}${userId}/`);

  return response.data.data;
}

export async function fetchUserActivity(userId, params = {}) {
  const response = await apiClient.get(`${BASE_URL}${userId}/activity/`, {
    params,
  });

  return response.data.data;
}

export async function fetchUserAdministrativeHistory(userId, params = {}) {
  const response = await apiClient.get(
    `${BASE_URL}${userId}/administrative-history/`,
    {
      params,
    },
  );

  return response.data.data;
}

export async function suspendUser(userId, reason) {
  const response = await apiClient.post(`${BASE_URL}${userId}/suspend/`, {
    reason,
  });

  return response.data;
}

export async function reactivateUser(userId) {
  const response = await apiClient.post(`${BASE_URL}${userId}/reactivate/`);

  return response.data;
}

export async function removeAdminAccess(userId, removal) {
  const response = await apiClient.post(
    `${BASE_URL}${userId}/remove-admin-access/`,
    removal,
  );

  return response.data;
}

export async function cancelAdminInvitation(userId) {
  const response = await apiClient.post(
    `${BASE_URL}${userId}/cancel-invitation/`,
  );

  return response.data;
}

export async function verifyUserEmail(userId, attestation) {
  const response = await apiClient.post(
    `${BASE_URL}${userId}/verify-email/`,
    attestation,
  );

  return response.data;
}

export async function fetchAdminLimit() {
  const response = await apiClient.get(`${BASE_URL}admin-limit/`);

  return response.data.data;
}

export async function updateAdminLimit(limit) {
  const response = await apiClient.patch(`${BASE_URL}admin-limit/`, { limit });

  return response.data.data;
}

export async function createAdmin(payload) {
  const response = await apiClient.post(`${BASE_URL}create-admin/`, payload);

  return response.data;
}

export async function resendAdminInvitation(userId) {
  const response = await apiClient.post(
    `${BASE_URL}${userId}/resend-invitation/`,
  );

  return response.data;
}
