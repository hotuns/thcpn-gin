import { useState } from "react";
import {
  Alert,
  Button,
  Descriptions,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  deviceCapabilityLabel,
  formatApiError,
  type Device,
  type AdminImageChannel,
  type DataStream,
  type ImageTypeUpdate,
  type JsonRecord,
} from "@thcpn/api";

export const imageTypes = (
  ["rgb", "red", "nir", "thermal", "other", "unknown"] as const
).map((value) => ({ value, label: deviceCapabilityLabel(value) }));
const choices = imageTypes;
export function recommend(name: string): Change | undefined {
  const text = name.trim().toLowerCase().replace(/[ _-]/g, "");
  if (/^(可见光|彩色|rgb|远景|近景|全景)(相机|摄像头)?[0-9]*$/.test(text))
    return "rgb";
  if (/^(近红外|nir)(相机|摄像头)?[0-9]*$/.test(text)) return "nir";
  if (/^(红光|red)(相机|摄像头)?[0-9]*$/.test(text)) return "red";
  if (/^(热红外|thermal)(相机|摄像头)?[0-9]*$/.test(text)) return "thermal";
}
type Camera = DataStream & { device: string };
type Change = ImageTypeUpdate["image_type"];
function source(row: Camera) {
  if (row.legacy_ndvi) return "旧 NDVI · 待确认";
  return row.review_required
    ? "待复核"
    : row.image_type_source === "stream"
      ? "单独登记"
      : "未登记";
}
async function cameraRows(devices: JsonRecord[]) {
  const rows: Camera[] = [];
  for (let i = 0; i < devices.length; i += 5) {
    const batch = await Promise.all(
      devices.slice(i, i + 5).map(async (d) => {
        const list = await api.admin.deviceDataStreams(String(d.id));
        return list.items
          .filter((s) => s.status === "active" && s.type === "image")
          .map((s) => ({ ...s, device: String(d.asset_no || d.name) }));
      }),
    );
    rows.push(...batch.flat());
  }
  return rows;
}

export function ImageTypeEditor({
  devices,
  selectedChannels,
  suggest,
  onClose,
}: {
  devices: JsonRecord[];
  selectedChannels?: AdminImageChannel[];
  suggest?: boolean;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: ["admin", "image-editor", ...devices.map((d) => d.id)],
    queryFn: () =>
      cameraRows(
        devices.filter(
          (d) => !Array.isArray(d.features) || d.features.includes("media"),
        ),
      ),
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const client = useQueryClient();
  const [selected, setSelected] = useState<React.Key[]>([]);
  const [draft, setDraft] = useState<Record<string, Change>>(() =>
    suggest
      ? Object.fromEntries(
          (selectedChannels ?? []).map((c) => [c.id, recommend(c.name)!]),
        )
      : {},
  );
  const [pairs, setPairs] = useState<Record<string, string>>({});
  const [review, setReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState("");
  const initial = new Map(selectedChannels?.map((c) => [c.id, c]));
  const rows = (query.data ?? []).filter(
    (s) => !selectedChannels || initial.has(s.id),
  );
  const stale =
    selectedChannels &&
    (rows.length !== selectedChannels.length ||
      rows.some((r) => {
        const old = initial.get(r.id)!;
        return (
          old.name !== r.name ||
          old.code !== r.code ||
          old.image_type !== r.image_type ||
          old.review_required !== !!r.review_required ||
          old.image_type_source !== r.image_type_source ||
          old.paired_nir_id !== r.paired_nir_id
        );
      }));
  const pending = rows.filter(
    (s) =>
      (draft[s.id] && (draft[s.id] !== s.image_type || s.review_required)) ||
      ((draft[s.id] ?? s.image_type) === "red" &&
        pairs[s.id] !== undefined &&
        pairs[s.id] !== (s.paired_nir_id ?? "")),
  );
  const pairOptions = (s: Camera) =>
    (query.data ?? [])
      .filter(
        (o) =>
          o.device_id === s.device_id &&
          (draft[o.id] ?? o.image_type) === "nir" &&
          (!o.review_required || draft[o.id]),
      )
      .map((o) => ({ value: o.id, label: o.name + " · " + o.code }));
  const affected = new Set(pending.map((s) => s.device_id));
  const save = async () => {
    setSaving(true);
    const errors: string[] = [];
    const saved: string[] = [];
    try {
      for (const id of affected) {
        const streams = pending.filter((row) => row.device_id === id);
        try {
          await api.admin.setImageTypes(
            id,
            streams.map((s) => ({
              stream_id: s.id,
              code: s.code,
              image_type: draft[s.id] ?? s.image_type!,
              previous_name: s.name,
              ...((draft[s.id] ?? s.image_type) === "red" &&
              pairs[s.id] !== undefined
                ? {
                    paired_nir_id: pairs[s.id],
                    previous_paired_nir_id: s.paired_nir_id ?? "",
                  }
                : {}),
              previous_type: s.image_type!,
              previous_source: s.image_type_source!,
            })),
          );
          saved.push(...streams.map((s) => s.id));
        } catch (e) {
          errors.push(streams[0].device + " · " + formatApiError(e).message);
        }
      }
      if (saved.length)
        await Promise.all([
          client.invalidateQueries({ queryKey: ["admin", "image-channels"] }),
          client.invalidateQueries({ queryKey: ["admin", "devices"] }),
          client.invalidateQueries({ queryKey: ["admin", "device"] }),
        ]);
      if (!errors.length) {
        onClose();
        return;
      }
      setResult(`已保存 ${saved.length} 个通道。失败：${errors.join("；")}`);
      setDraft({});
      setPairs({});
      setReview(false);
      setSelected([]);
      await query.refetch();
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      width={1100}
      title={review ? "确认影像类型" : "编辑影像类型"}
      onCancel={() => {
        if (!saving) onClose();
      }}
      closable={!saving}
      maskClosable={false}
      footer={
        <Space>
          <Button
            disabled={saving}
            onClick={() => (review ? setReview(false) : onClose())}
          >
            {review ? "返回修改" : "取消"}
          </Button>
          <Button
            type="primary"
            disabled={
              !!stale || !pending.length || query.isFetching || query.isError
            }
            loading={saving}
            onClick={() => (review ? void save() : setReview(true))}
          >
            {review ? "确认保存" : `核对修改（${pending.length}）`}
          </Button>
        </Space>
      }
    >
      {query.error && (
        <Alert
          type="error"
          title={formatApiError(query.error).message}
          action={<Button onClick={() => void query.refetch()}>重试</Button>}
        />
      )}
      {stale && query.isSuccess && (
        <Alert type="warning" title="通道已变化，请关闭并刷新列表后重新核对" />
      )}
      {result && <Alert type="warning" title={result} />}
      {suggest && !review && (
        <Alert
          type="info"
          title="推荐仅依据通道名称，请核对照片和实际波段。可见光彩照与专用红光不能互换。"
        />
      )}
      {review ? (
        <Alert
          type="warning"
          title={`将修改 ${affected.size} 台设备的 ${pending.length} 个通道。仅修改平台分类，不下发设备配置。波段不匹配的任务将等待修正。`}
        />
      ) : (
        <Space wrap>
          <Typography.Text>
            已选 {selected.length} / {rows.length} 个通道
          </Typography.Text>
          <Select
            placeholder="统一设置已选通道"
            value={null}
            disabled={!selected.length}
            style={{ minWidth: 180 }}
            options={choices}
            onChange={(value: Change) => {
              setDraft((prev) => ({
                ...prev,
                ...Object.fromEntries(selected.map((id) => [id, value])),
              }));
              setSelected([]);
            }}
          />
          {rows.some((r) => r.review_required) && (
            <Button
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  ...Object.fromEntries(
                    rows
                      .filter(
                        (r) => r.review_required && selected.includes(r.id),
                      )
                      .map((r) => [r.id, r.image_type!]),
                  ),
                }))
              }
              disabled={!selected.length}
            >
              确认已选原分类
            </Button>
          )}
          <Button
            type="link"
            disabled={!selected.length}
            onClick={() => setSelected([])}
          >
            清空勾选
          </Button>
        </Space>
      )}
      <Table<Camera>
        size="small"
        rowKey="id"
        key={String(review)}
        loading={query.isLoading}
        pagination={{
          pageSize: 15,
          hideOnSinglePage: true,
          showSizeChanger: false,
        }}
        dataSource={review ? pending : rows}
        scroll={{ x: 960 }}
        locale={{ emptyText: "没有启用的图片通道" }}
        rowSelection={
          review
            ? undefined
            : {
                selectedRowKeys: selected,
                onChange: setSelected,
                selections: [Table.SELECTION_ALL, Table.SELECTION_NONE],
              }
        }
        columns={[
          { title: "资产编号", dataIndex: "device" },
          {
            title: "相机 / 通道编码",
            render: (_, s) => (
              <>
                {s.name}
                <br />
                <Typography.Text code copyable>
                  {s.code}
                </Typography.Text>
              </>
            ),
            filters: Array.from(new Set(rows.map((s) => s.code)), (value) => ({
              text: value,
              value,
            })),
            filterSearch: true,
            onFilter: (v, s) => s.code === v,
          },
          {
            title: "当前影像",
            render: (_, s) => deviceCapabilityLabel(s.image_type),
            filters: imageTypes.map((o) => ({ text: o.label, value: o.value })),
            onFilter: (v, s) => s.image_type === v,
          },
          { title: "来源", render: (_, s) => source(s) },
          {
            title: "使用中任务",
            hidden: !selectedChannels,
            render: (_, s) => initial.get(s.id)?.task_count,
          },
          {
            title: "近红外配对",
            width: 190,
            render: (_, s) => {
              if ((draft[s.id] ?? s.image_type) !== "red") return "—";
              const id = pairs[s.id] ?? s.paired_nir_id;
              const options = pairOptions(s);
              return review ? (
                (options.find((o) => o.value === id)?.label ?? "未配对")
              ) : (
                <Select
                  style={{ width: "100%" }}
                  placeholder="可选"
                  allowClear
                  options={options}
                  value={id || undefined}
                  onChange={(v) =>
                    setPairs((prev) => ({ ...prev, [s.id]: v ?? "" }))
                  }
                />
              );
            },
          },
          {
            title: "调整为",
            width: 165,
            render: (_, s) =>
              review ? (
                deviceCapabilityLabel(draft[s.id] ?? s.image_type)
              ) : (
                <Select
                  style={{ width: "100%" }}
                  options={choices}
                  value={draft[s.id] ?? s.image_type}
                  onChange={(v: Change) =>
                    setDraft((old) => ({ ...old, [s.id]: v }))
                  }
                />
              ),
          },
        ]}
      />
    </Modal>
  );
}

export function DeviceAbilities({
  device,
  onEdit,
}: {
  device: JsonRecord;
  onEdit: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const d = device as unknown as Device;
  const algorithms = [
    ...new Set(
      d.processing_options
        ?.filter((o) => o.complete && o.device_id === d.id)
        .map((o) => o.name),
    ),
  ];
  const controls = (d.operation_features ?? []).map((v) =>
    deviceCapabilityLabel(v),
  );
  const tags = (labels: string[]) =>
    labels.length ? (
      <Space size={[4, 4]} wrap>
        {labels.map((v) => (
          <Tag key={v}>{v}</Tag>
        ))}
      </Space>
    ) : (
      "—"
    );
  const hasImages = d.features?.includes("media");
  const images = useQuery({
    queryKey: ["admin", "device", d.id, "image-types"],
    queryFn: () => cameraRows([device]),
    enabled: !!hasImages,
  });
  return (
    <section className="admin-detail-section">
      <div className="admin-detail-section-head">
        <h2>设备能力</h2>
        <Space wrap>
          {hasImages && (
            <Button type="primary" onClick={() => setEditing(true)}>
              编辑影像类型
            </Button>
          )}
          <Button onClick={onEdit}>运维与扩展能力</Button>
        </Space>
      </div>
      <Descriptions
        size="small"
        bordered
        column={1}
        items={[
          {
            key: "capture",
            label: "采集能力",
            children: tags(
              (d.capture_features ?? []).map((v) => deviceCapabilityLabel(v)),
            ),
          },
          { key: "control", label: "运维能力", children: tags(controls) },
          { key: "algorithms", label: "可用算法", children: tags(algorithms) },
        ]}
      />
      {images.error && (
        <Alert type="error" title={formatApiError(images.error).message} />
      )}
      {hasImages && (
        <Table<Camera>
          size="small"
          rowKey="id"
          loading={images.isLoading}
          dataSource={images.data}
          pagination={false}
          columns={[
            { title: "相机", dataIndex: "name" },
            {
              title: "通道编码",
              render: (_, s) => (
                <Typography.Text code copyable>
                  {s.code}
                </Typography.Text>
              ),
            },
            {
              title: "影像类型",
              render: (_, s) => deviceCapabilityLabel(s.image_type),
            },
            { title: "来源", render: (_, s) => source(s) },
          ]}
        />
      )}
      {editing && (
        <ImageTypeEditor devices={[device]} onClose={() => setEditing(false)} />
      )}
    </section>
  );
}
