import { api } from "@thcpn/api";

export const adminAtlas = import.meta.env.BASE_URL === "/admin/";
type ImageFilters = Record<string, string | number>;

export const atlasApi = {
  get atlas() {
    return adminAtlas ? api.adminAtlas : api.atlas;
  },
  get dashboard() {
    return api.dashboard;
  },
  get projects() {
    return api.projects;
  },
  get sites() {
    return api.sites;
  },
  get scopeOptions() {
    return api.adminAtlas.options;
  },
  get devices() {
    return adminAtlas ? {
      map: (_scope: string) => api.admin.deviceMap(false),
      nodes: api.admin.deviceNodes,
      nodeRuntime: api.admin.nodeRuntime,
      runtime: api.admin.deviceRuntime,
      profile: api.admin.deviceProfile,
      liveSession: api.admin.cameraLive,
    } : api.devices;
  },
  get dataStreams() {
    return adminAtlas ? { list: api.admin.deviceDataStreams } : api.dataStreams;
  },
  get telemetry() {
    return adminAtlas ? { dataStream: api.admin.dataStreamTelemetry } : api.telemetry;
  },
  media: {
    get images() {
      return adminAtlas ? api.admin.deviceImages : api.media.images;
    },
    dataStream: (deviceId: string, streamId: string, filters: ImageFilters) => adminAtlas
      ? api.admin.deviceImages(deviceId, { ...filters, data_stream_id: streamId })
      : api.media.dataStream(streamId, filters),
  },
};
