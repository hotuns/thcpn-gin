import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Card,
  Image,
  Input,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from "antd";
import { Link } from "react-router-dom";
import {
  api,
  deviceCapabilityLabel,
  formatApiErrorText,
  type Device,
  type AdminImageChannel as Channel,
} from "@thcpn/api";
import { PageHeader } from "@thcpn/ui";
import { ImageTypeEditor, imageTypes, recommend } from "./admin-image-types";

function ChannelPhoto({ row }: { row: Channel }) {
  const policy = useQuery({
    queryKey: ["system-policy"],
    queryFn: api.systemPolicy,
    staleTime: 30000,
  });
  const days = Math.min(30, policy.data?.values.media_days ?? 1);
  const photo = useQuery({
    queryKey: ["admin", "channel-photo", row.device_id, row.id, days],
    enabled: !policy.isPending,
    staleTime: 60000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const now = Date.now();
      const data = await api.admin.deviceMedia(row.device_id, {
        data_stream_id: row.id,
        media_type: "image",
        page: 1,
        page_size: 1,
        start_time: new Date(now - days * 86400000).toISOString(),
        end_time: new Date(now).toISOString(),
      });
      return data.items.find((item) => item.data_stream_id === row.id) ?? null;
    },
  });
  if (photo.isError)
    return (
      <Button size="small" onClick={() => void photo.refetch()}>
        重试
      </Button>
    );
  if (photo.isPending) return "加载中";
  if (!photo.data) return `近 ${days} 天无图`;
  return (
    <Image
      width={96}
      height={60}
      style={{ objectFit: "cover" }}
      alt={row.name}
      src={photo.data.thumbnail_url || photo.data.preview_url}
      preview={{ src: photo.data.preview_url }}
    />
  );
}

function AlgorithmSummary({ device }: { device: Device }) {
  const plans =
    device.processing_options?.filter(
      (o) => o.complete && o.device_id === device.id,
    ) ?? [];
  const channels = device.capture_features ?? [];
  const missing = [
    ["rgb", "可见光 RGB"],
    ["red", "红光"],
    ["nir", "近红外"],
  ].filter(([key]) => !channels.includes(key));
  return (
    <Space wrap>
      <Typography.Text strong>可用方案</Typography.Text>
      {plans.length
        ? plans.map((p) => (
            <Tag color="green" key={p.plan_id}>
              {p.name}
            </Tag>
          ))
        : "暂无"}
      {missing.some(([k]) => k === "rgb") && (
        <Tag>盖度等算法缺少可见光 RGB</Tag>
      )}
      {missing.some(([k]) => k !== "rgb") && (
        <Tag color="orange">
          NDVI 待确认：
          {missing
            .filter(([k]) => k !== "rgb")
            .map(([, name]) => name)
            .join("、")}
        </Tag>
      )}
    </Space>
  );
}
export function ImageChannels({ device }: { device?: Device }) {
  const deviceId = device?.id;
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [photos, setPhotos] = useState(!!deviceId);
  const [selection, setSelection] = useState<Channel[]>([]);
  const [editor, setEditor] = useState<{ rows: Channel[]; suggest: boolean }>();
  const catalog = useQuery({
    queryKey: ["admin", "channel-products"],
    queryFn: api.admin.productCatalog,
    enabled: !deviceId,
  });
  const query = useQuery({
    queryKey: ["admin", "image-channels", deviceId, filters, page],
    queryFn: () =>
      api.admin.imageChannels({
        ...filters,
        device_id: deviceId ?? "",
        page,
        page_size: 20,
      }),
    refetchOnWindowFocus: false,
  });
  function filter(key: string, value?: string) {
    setFilters((old) => ({
      ...old,
      [key]: value ?? "",
      ...(key === "series_id" ? { model_id: "" } : {}),
    }));
    setSelection([]);
    setPage(1);
  }
  const series = catalog.data?.series ?? [];
  const models = (catalog.data?.models ?? []).filter(
    (m) => !filters.series_id || m.series_id === filters.series_id,
  );
  const suggestions = selection.filter(
    (row) => row.image_type === "unknown" && recommend(row.name),
  );
  return (
    <Card
      title={deviceId ? "图片通道" : undefined}
      extra={
        deviceId && <Button onClick={() => void query.refetch()}>刷新</Button>
      }
    >
      <Space orientation="vertical" size={16} style={{ width: "100%" }}>
        {device && <AlgorithmSummary device={device} />}
        <Space wrap>
          <Input.Search
            allowClear
            placeholder="设备、资产编号、通道名称或编码"
            style={{ width: 280 }}
            onSearch={(v) => filter("search", v)}
          />
          {!deviceId && (
            <>
              <Input.Search
                allowClear
                placeholder="组织名称"
                style={{ width: 180 }}
                onSearch={(v) => filter("organization", v)}
              />
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="产品系列"
                style={{ width: 220 }}
                options={series.map((s) => ({ value: s.id, label: s.name_zh }))}
                onChange={(v) => filter("series_id", v)}
              />
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="产品型号"
                style={{ width: 230 }}
                value={filters.model_id || undefined}
                options={models.map((m) => ({ value: m.id, label: m.name_zh }))}
                onChange={(v) => filter("model_id", v)}
              />
            </>
          )}
          <Select
            allowClear
            placeholder="全部影像类型"
            style={{ width: 156 }}
            options={[...imageTypes, { value: "review", label: "待复核" }]}
            onChange={(v) => filter("image_type", v)}
          />
          <Switch
            checked={photos}
            onChange={setPhotos}
            checkedChildren="隐藏照片"
            unCheckedChildren="显示照片"
          />
        </Space>
        <Space wrap>
          <Button
            type="primary"
            disabled={!selection.length}
            onClick={() => setEditor({ rows: selection, suggest: false })}
          >
            批量设置（{selection.length}）
          </Button>
          <Button
            disabled={!suggestions.length}
            onClick={() => setEditor({ rows: suggestions, suggest: true })}
          >
            核对推荐（{suggestions.length}）
          </Button>
          <Button disabled={!selection.length} onClick={() => setSelection([])}>
            取消选择
          </Button>
          {!deviceId && (
            <Button
              loading={query.isFetching}
              onClick={() => {
                setSelection([]);
                void query.refetch();
              }}
            >
              刷新
            </Button>
          )}
        </Space>
        {query.error && (
          <Alert type="error" title={formatApiErrorText(query.error)} />
        )}
        <Table<Channel>
          size="small"
          rowKey="id"
          scroll={{ x: "max-content" }}
          loading={query.isFetching}
          dataSource={query.data?.items}
          rowSelection={{
            preserveSelectedRowKeys: true,
            selectedRowKeys: selection.map((s) => s.id),
            onChange: (_, rows) => setSelection(rows),
          }}
          pagination={{
            current: page,
            pageSize: 20,
            total: query.data?.total,
            showSizeChanger: false,
            showTotal: (n) => `共 ${n} 个通道`,
            onChange: setPage,
          }}
          locale={{
            emptyText:
              deviceId && !Object.values(filters).some(Boolean)
                ? "暂无启用的图片通道，请在设备配置中核对相机配置和平台同步状态"
                : "没有匹配的通道",
          }}
          columns={[
            {
              title: "最近照片",
              hidden: !photos,
              render: (_, row) => <ChannelPhoto row={row} />,
            },
            {
              title: "设备",
              hidden: !!deviceId,
              render: (_, r) => (
                <>
                  <Link to={`/admin/devices/${r.device_id}?tab=images`}>
                    {r.device_name}
                  </Link>
                  <br />
                  {r.asset_no}
                </>
              ),
            },
            {
              title: "组织 / 型号",
              hidden: !!deviceId,
              render: (_, r) => (
                <>
                  {r.organization || "未分配"}
                  <br />
                  {r.model || "—"}
                </>
              ),
            },
            {
              title: "通道",
              render: (_, r) => (
                <>
                  {r.name} <Typography.Text code>{r.code}</Typography.Text>
                </>
              ),
            },
            {
              title: "影像类型",
              render: (_, r) => (
                <Space>
                  {deviceCapabilityLabel(r.image_type)}
                  {r.review_required && <Tag color="orange">待复核</Tag>}
                  {r.legacy_ndvi && <Tag>旧 NDVI</Tag>}
                  {r.paired_nir_id && <Tag color="green">已配对</Tag>}
                </Space>
              ),
            },
            {
              title: "名称推荐",
              render: (_, r) =>
                r.image_type === "unknown" && recommend(r.name)
                  ? deviceCapabilityLabel(recommend(r.name))
                  : "—",
            },
            { title: "使用中任务", dataIndex: "task_count" },
            {
              title: "操作",
              fixed: "right",
              render: (_, r) => (
                <Button
                  size="small"
                  onClick={() => setEditor({ rows: [r], suggest: false })}
                >
                  编辑影像类型
                </Button>
              ),
            },
          ]}
        />
      </Space>
      {editor && (
        <ImageTypeEditor
          devices={[
            ...new Map(
              editor.rows.map((r) => [
                r.device_id,
                { id: r.device_id, asset_no: r.asset_no, name: r.device_name },
              ]),
            ).values(),
          ]}
          selectedChannels={editor.rows}
          suggest={editor.suggest}
          onClose={() => {
            setEditor(undefined);
            setSelection([]);
          }}
        />
      )}
    </Card>
  );
}
export default function AdminChannelsPage() {
  return (
    <>
      <PageHeader title="影像通道" />
      <ImageChannels />
    </>
  );
}
