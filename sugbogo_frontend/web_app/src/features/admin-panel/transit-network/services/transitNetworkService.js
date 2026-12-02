import apiClient from "@/shared/api/apiClient";
import { loadTransitReferences } from "./loadTransitReferences";

const BASE_URL = "/admin/transit/";

function unwrapData(response) {
  return response.data.data;
}

export async function fetchTransitPublication({ signal } = {}) {
  const response = await apiClient.get(`${BASE_URL}publication/`, { signal });
  return unwrapData(response);
}

export async function fetchTransitPublicationJob(jobId, { signal } = {}) {
  const response = await apiClient.get(`${BASE_URL}publication-jobs/${jobId}/`, { signal });
  return unwrapData(response);
}

export async function retryTransitPublicationJob(jobId) {
  const response = await apiClient.post(`${BASE_URL}publication-jobs/${jobId}/retry/`);
  return unwrapData(response).job;
}

/** Replay the original staged request, including the revision reviewed at submission. */
export async function stageTransitRecord({ request, revision, key }) {
  const { collection, method, id, data } = request;
  const path = `${BASE_URL}${collection}/${id == null ? "" : `${id}/`}`;
  const config = {
    headers: {
      "X-Transit-Base-Revision": String(revision),
      "Idempotency-Key": key,
    },
  };
  const response = method === "delete"
    ? await apiClient.delete(path, config)
    : await apiClient[method](path, data, config);
  return unwrapData(response).job;
}

export async function fetchJeepneyRoutes(params = {}, { signal } = {}) {
  const response = await apiClient.get(`${BASE_URL}routes/`, { params, signal });

  return unwrapData(response);
}

export function fetchJeepneyRouteReferences(options = {}) {
  return loadTransitReferences(fetchJeepneyRoutes, options);
}

export async function fetchJeepneyRoute(routeId, { signal } = {}) {
  const response = await apiClient.get(`${BASE_URL}routes/${routeId}/`, { signal });

  return unwrapData(response);
}

export async function createJeepneyRoute(data) {
  const response = await apiClient.post(`${BASE_URL}routes/`, data);

  return unwrapData(response);
}

export async function updateJeepneyRoute(routeId, data) {
  const response = await apiClient.patch(
    `${BASE_URL}routes/${routeId}/`,
    data,
  );

  return unwrapData(response);
}

export async function fetchRouteVariants(params = {}, { signal } = {}) {
  const response = await apiClient.get(`${BASE_URL}route-variants/`, {
    params,
    signal,
  });

  return unwrapData(response);
}

export async function deleteJeepneyRoute(routeId) {
  const response = await apiClient.delete(`${BASE_URL}routes/${routeId}/`);
  return unwrapData(response);
}

export async function fetchRouteVariant(variantId, { signal } = {}) {
  const response = await apiClient.get(
    `${BASE_URL}route-variants/${variantId}/`,
    { signal },
  );

  return unwrapData(response);
}

export async function createRouteVariant(data) {
  const response = await apiClient.post(`${BASE_URL}route-variants/`, data);

  return unwrapData(response);
}

export async function updateRouteVariant(variantId, data) {
  const response = await apiClient.patch(
    `${BASE_URL}route-variants/${variantId}/`,
    data,
  );

  return unwrapData(response);
}

export async function deleteRouteVariant(variantId) {
  const response = await apiClient.delete(`${BASE_URL}route-variants/${variantId}/`);
  return unwrapData(response);
}

export async function fetchTransitPoints(params = {}, { signal } = {}) {
  const response = await apiClient.get(`${BASE_URL}transit-points/`, {
    params,
    signal,
  });

  return unwrapData(response);
}

/** Load every stop page for route editing without changing browser-list pagination. */
export function fetchTransitPointReferences(options = {}) {
  return loadTransitReferences(fetchTransitPoints, options);
}

/** Load every direction page for the map reference layer. */
export function fetchRouteVariantReferences(options = {}) {
  return loadTransitReferences(fetchRouteVariants, options);
}

export async function fetchTransitPoint(transitPointId, { signal } = {}) {
  const response = await apiClient.get(
    `${BASE_URL}transit-points/${transitPointId}/`,
    { signal },
  );

  return unwrapData(response);
}

export async function createTransitPoint(data) {
  const response = await apiClient.post(`${BASE_URL}transit-points/`, data);

  return unwrapData(response);
}

export async function updateTransitPoint(transitPointId, data) {
  const response = await apiClient.patch(
    `${BASE_URL}transit-points/${transitPointId}/`,
    data,
  );

  return unwrapData(response);
}

export async function deleteTransitPoint(transitPointId) {
  const response = await apiClient.delete(
    `${BASE_URL}transit-points/${transitPointId}/`,
  );

  return unwrapData(response);
}
