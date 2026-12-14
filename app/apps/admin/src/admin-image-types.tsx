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
  type DataStream,
  type ImageTypeUpdate,
  type JsonRecord,
} from "@thcpn/api";

export const imageTypes = (
  ["rgb", "red", "nir", "thermal", "other", "unknown"] as const
).map((value) => ({ value, label: deviceCapabilityLabel(value) }));
const choices = [{ value: "inherit", label: "沿用型号" }, ...imageTypes];
type Camera = DataStream & { device: string };
type Change = ImageTypeUpdate["image_type"];
function source(row: Camera) {
  if (row.legacy_ndvi) return "旧 NDVI · 待确认";
  return row.image_type_source === "stream"
    ? "单台指定"
    : row.image_type_source === "model"
      ? "型号默认"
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
  onClose,
}: {
  devices: JsonRecord[];
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: ["admin", "image-editor", ...devices.map((d) => d.id)],
    queryFn: () => cameraRows(devices.filter((d) =>
      !Array.isArray(d.features) || d.features.includes("media"),
    )),
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const client = useQueryClient();
  const [selected, setSelected] = useState<React.Key[]>([]);
  const [draft, setDraft] = useState<Record<string, Change>>({});
  const [review, setReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState("");
  const rows = query.data ?? [];
  const pending = rows.filter(
    (s) =>
      draft[s.id] &&
      draft[s.id] !==
        (s.image_type_source === "stream" ? s.image_type : "inherit"),
  );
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
              image_type: draft[s.id],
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
          client.invalidateQueries({ queryKey: ["admin", "devices"] }),
          client.invalidateQueries({ queryKey: ["admin", "device"] }),
        ]);
      if (!errors.length) {
        onClose();
        return;
      }
      setResult(`已保存 ${saved.length} 个通道。失败：${errors.join("；")}`);
      setDraft({});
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
      width={920}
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
            disabled={!pending.length || query.isFetching || query.isError}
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
      {result && <Alert type="warning" title={result} />}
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
        scroll={{ x: 720 }}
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
            title: "调整为",
            width: 165,
            render: (_, s) =>
              review ? (
                choices.find((c) => c.value === draft[s.id])?.label
              ) : (
                <Select
                  style={{ width: "100%" }}
                  options={choices}
                  value={
                    draft[s.id] ??
                    (s.image_type_source === "stream"
                      ? s.image_type
                      : "inherit")
                  }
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
