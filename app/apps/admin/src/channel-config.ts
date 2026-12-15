import {
  api,
  type JsonRecord,
  type ImageType,
  type DataStream,
} from "@thcpn/api";

export type ChannelDraft = {
  code: string;
  name: string;
  type: ImageType;
  previous?: DataStream;
};

export function channelIdentity(image: JsonRecord) {
  const code = String(image.key ?? "").trim();
  const name =
    [image.name, image.dest, image.desc, code]
      .map((v) => String(v ?? "").trim())
      .find(Boolean) ?? code;
  return { code, name };
}

// Resolve only after a successful configuration sync. Never copy stream IDs
// between devices or send classification metadata to the acquisition service.
export async function saveChannelDrafts(
  device: string,
  drafts: ChannelDraft[],
) {
  const { items } = await api.admin.deviceDataStreams(device);
  const updates = drafts.map(({ code, name, type, previous }) => {
    const row = items.find(
      (s) =>
        s.device_id === device &&
        s.type === "image" &&
        s.status === "active" &&
        s.code === code,
    );
    if (
      !row ||
      row.name !== name ||
      (previous
        ? previous.id !== row.id ||
          previous.image_type !== row.image_type ||
          previous.image_type_source !== row.image_type_source
        : row.image_type_source !== "unknown")
    ) {
      throw new Error(`通道 ${code} 已变化或尚未同步，请在图片通道中核对`);
    }
    return {
      stream_id: row.id,
      code,
      previous_name: name,
      image_type: type,
      previous_type: row.image_type!,
      previous_source: row.image_type_source!,
    };
  });
  await api.admin.setImageTypes(device, updates);
}
