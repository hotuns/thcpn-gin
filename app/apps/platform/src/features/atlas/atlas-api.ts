import { api } from "@thcpn/api";

export const adminAtlas = import.meta.env.BASE_URL === "/admin/";
type ImageFilters = Record<string, string | number>;

export const atlasApi = {
  atlas: adminAtlas ? api.adminAtlas : api.atlas,
  dashboard: api.dashboard,
  projects: api.projects,
  sites: api.sites,
  scopeOptions: api.adminAtlas.options,
  devices: adminAtlas ? {
    map: (_scope: string) => api.admin.deviceMap(true),
    nodes: api.admin.deviceNodes,
    nodeRuntime: api.admin.nodeRuntime,
    runtime: api.admin.deviceRuntime,
    profile: api.admin.deviceProfile,
  } : api.devices,
  dataStreams: adminAtlas ? { list: api.admin.deviceDataStreams } : api.dataStreams,
  telemetry: adminAtlas ? { dataStream: api.admin.dataStreamTelemetry } : api.telemetry,
  media: {
    images: adminAtlas ? api.admin.deviceImages : api.media.images,
    dataStream: (deviceId: string, streamId: string, filters: ImageFilters) => adminAtlas
      ? api.admin.deviceImages(deviceId, { ...filters, data_stream_id: streamId })
      : api.media.dataStream(streamId, filters),
  },
};
