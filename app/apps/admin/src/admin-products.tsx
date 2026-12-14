import { OperationSettings, operations } from "./operation-settings";
import { imageTypes } from "./admin-image-types";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, Drawer, Form, Input, InputNumber, Modal, Popconfirm, Segmented, Select, Space, Table, Tag, Typography } from "antd";
import { ApiError, api, formatApiError, type ProductBusinessType, type ProductModel, type ProductSeries, type ProductSourceFamily, type ProductTargetKind } from "@thcpn/api";
import { PageHeader, StateView } from "@thcpn/ui";

const businessTypeLabels: Record<ProductBusinessType, { label: string; color: string }> = {
  standalone: { label: "独立站", color: "blue" },
  network: { label: "组网站", color: "cyan" },
  carbon: { label: "碳汇站", color: "green" },
  camera: { label: "视频站", color: "purple" },
};

const targetKindLabels: Record<ProductTargetKind, string> = {
  device: "主设备 / 网关",
  node: "组网子节点",
};

const sourceFamilyLabels: Record<ProductSourceFamily, string> = {
  thcpn: "THCPN",
  lorawan_v2: "LoRaWAN",
  carbon: "碳汇服务",
  camera: "视频接入",
};

export default function AdminProductsPage() {
  const client = useQueryClient();
  const refresh = () =>
    Promise.all(
      ["product-catalog", "devices", "device-map", "device"].map((key) =>
        client.invalidateQueries({ queryKey: ["admin", key] }),
      ),
    );
  const query = useQuery({
    queryKey: ["admin", "product-catalog"],
    queryFn: api.admin.productCatalog,
  });

  const [view, setView] = useState<"models" | "series">("models");
  const [businessFilter, setBusinessFilter] = useState<string>();
  const [familyFilter, setFamilyFilter] = useState<string>();
  const [seriesFilter, setSeriesFilter] = useState<string>();
  const [editingSeries, setEditingSeries] = useState<ProductSeries | "new" | null>(null);
  const [editingModel, setEditingModel] = useState<ProductModel | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [seriesForm] = Form.useForm();
  const [modelForm] = Form.useForm();
  const modelFamily = Form.useWatch("source_family", modelForm);
  const [modal, modalHolder] = Modal.useModal();

  const seriesList = query.data?.series ?? [];
  const modelsList = query.data?.models ?? [];
  const seriesById = useMemo(
    () => new Map(seriesList.map((s) => [s.id, s])),
    [seriesList],
  );
  const modelCountBySeries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of modelsList) {
      counts.set(model.series_id, (counts.get(model.series_id) ?? 0) + 1);
    }
    return counts;
  }, [modelsList]);

  const filteredSeries = useMemo(
    () =>
      seriesList.filter(
        (s) => !businessFilter || s.business_type === businessFilter,
      ),
    [seriesList, businessFilter],
  );

  const filteredModels = useMemo(
    () =>
      modelsList.filter((m) => {
        const s = seriesById.get(m.series_id);
        if (businessFilter && s?.business_type !== businessFilter) return false;
        if (familyFilter && m.source_family !== familyFilter) return false;
        if (seriesFilter && m.series_id !== seriesFilter) return false;
        return true;
      }),
    [modelsList, seriesById, businessFilter, familyFilter, seriesFilter],
  );

  const selectedModelSeriesId = Form.useWatch("series_id", modelForm);
  const selectedModelSeries = selectedModelSeriesId
    ? seriesById.get(selectedModelSeriesId)
    : undefined;

  const openSeries = (item: ProductSeries | "new") => {
    setEditingSeries(item);
    seriesForm.setFieldsValue(
      item === "new"
        ? {
            name_zh: "",
            name_en: "",
            business_type: "standalone",
            target_kind: "device",
            status: "active",
            sort_order: 100,
          }
        : item,
    );
  };

  const openModel = (item: ProductModel | "new", defaultSeriesId?: string) => {
    setEditingModel(item);
    const series = defaultSeriesId ? seriesById.get(defaultSeriesId) : undefined;
    modelForm.setFieldsValue(
      item === "new"
        ? {
            series_id: defaultSeriesId,
            name_zh: "",
            name_en: "",
            source_family: series?.target_kind === "node" ? "lorawan_v2" : "thcpn",
            status: "active",
            sort_order: 100,
          }
        : { ...item, operation_defaults: item.operation_defaults ?? {}, channels: Object.entries(item.image_defaults ?? {}).map(([code, type]) => ({ code, type })) },
    );
  };

  const saveSeries = async () => {
    setBusy(true);
    setFeedback("");
    try {
      const fields = await seriesForm.validateFields();
      await api.admin.upsertProductSeries({
        ...fields,
        id: editingSeries !== "new" ? editingSeries?.id : undefined,
      });
      setFeedback(editingSeries === "new" ? "产品系列已新增" : "产品系列已更新");
      setEditingSeries(null);
      seriesForm.resetFields();
      await refresh();
    } catch (error) {
      if (!(error as any)?.errorFields) setFeedback(formatApiError(error).message);
    } finally {
      setBusy(false);
    }
  };

  const removeSeries = async (item: ProductSeries) => {
    try {
      await api.admin.deleteProductSeries(item.id);
      setFeedback("产品系列已删除");
      await refresh();
    } catch (error) {
      setFeedback(
        error instanceof ApiError && error.status === 409
          ? "该系列下仍有产品型号，无法删除，可改为停用。"
          : formatApiError(error).message,
      );
    }
  };

  const saveModel = async () => {
    setBusy(true);
    setFeedback("");
    try {
      const { channels = [], ...fields } = await modelForm.validateFields();
      const codes = channels.map((entry: { code: string }) => entry.code.trim());
      const duplicate = codes.findIndex((code: string, i: number) => codes.indexOf(code) !== i);
      if (duplicate !== -1) {
        modelForm.setFields([{ name: ["channels", duplicate, "code"], errors: ["通道编码不能重复"] }]);
        return;
      }
      const defaults = fields.source_family === "thcpn"
        ? Object.fromEntries(channels.map((entry: { code: string; type: string }) => [entry.code.trim(), entry.type]))
        : {};
      const operationDefaults = fields.source_family === "camera" || selectedModelSeries?.target_kind === "node"
        ? {} : fields.operation_defaults ?? {};
      if (editingModel && editingModel !== "new") {
        const old = editingModel.image_defaults ?? {};
        const changed = Object.keys({ ...old, ...defaults }).filter((code) => old[code] !== defaults[code]);
        const changes = operations.filter(({code}) =>
          editingModel.operation_defaults?.[code] !== operationDefaults[code]);
        if ((changed.length || changes.length) && !await modal.confirm({
          title: "确认修改型号默认设置？",
          content: <>
            <p>所有沿用此型号的设备会立即更新，单台指定的设置保留。</p>
            {changes.map(({code, label}) => <p key={code}>{label}将{operationDefaults[code] === undefined
              ? "沿用接入服务" : operationDefaults[code] ? "启用" : "关闭"}</p>)}
            {!!changed.length && <p>影像通道 {changed.join("、")} 将更新，波段不匹配的任务将等待修正。</p>}
          </>,
          okText: "确认修改",
          cancelText: "返回检查",
        })) return;
      }
      await api.admin.upsertProductModel({
        ...fields,
        image_defaults: defaults,
        operation_defaults: operationDefaults,
        id: editingModel !== "new" ? editingModel?.id : undefined,
      });
      setFeedback(editingModel === "new" ? "产品型号已新增" : "产品型号已更新");
      setEditingModel(null);
      modelForm.resetFields();
      await refresh();
    } catch (error) {
      if (!(error as any)?.errorFields) setFeedback(formatApiError(error).message);
    } finally {
      setBusy(false);
    }
  };

  const removeModel = async (item: ProductModel) => {
    try {
      await api.admin.deleteProductModel(item.id);
      setFeedback("产品型号已删除");
      await refresh();
    } catch (error) {
      setFeedback(
        error instanceof ApiError && error.status === 409
          ? "该型号已被设备或物理节点引用，无法删除，可改为停用。"
          : formatApiError(error).message,
      );
    }
  };

  return (
    <>
      {modalHolder}
      <PageHeader title="产品维护" />
      <Card styles={{ body: { padding: 0 } }}>
        <div className="admin-list-toolbar" style={{ flexWrap: "wrap", gap: 8 }}>
          <Space wrap>
            <Segmented
              value={view}
              onChange={(next) => setView(next as "models" | "series")}
              options={[
                { value: "models", label: `产品型号 (${modelsList.length})` },
                { value: "series", label: `产品系列 (${seriesList.length})` },
              ]}
            />
            <Select
              allowClear
              placeholder="前端业务分类"
              style={{ width: 140 }}
              value={businessFilter}
              onChange={setBusinessFilter}
              options={Object.entries(businessTypeLabels).map(([k, v]) => ({
                value: k,
                label: v.label,
              }))}
            />
            {view === "models" && (
              <>
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder="按产品系列筛选"
                  style={{ width: 200 }}
                  value={seriesFilter}
                  onChange={setSeriesFilter}
                  options={seriesList.map((s) => ({ value: s.id, label: s.name_zh }))}
                />
                <Select
                  allowClear
                  placeholder="数据接入协议"
                  style={{ width: 140 }}
                  value={familyFilter}
                  onChange={setFamilyFilter}
                  options={Object.entries(sourceFamilyLabels).map(([k, label]) => ({
                    value: k,
                    label,
                  }))}
                />
              </>
            )}
          </Space>
          <Space>
            <Button loading={query.isFetching} onClick={() => void query.refetch()}>
              刷新
            </Button>
            {view === "series" ? (
              <Button type="primary" onClick={() => openSeries("new")}>
                新增产品系列
              </Button>
            ) : (
              <Button type="primary" onClick={() => openModel("new", seriesFilter)}>
                新增产品型号
              </Button>
            )}
          </Space>
        </div>
        {feedback && <div className="admin-feedback">{feedback}</div>}
        {query.isLoading ? (
          <StateView type="loading" title="正在加载产品目录" description="正在读取产品系列与产品型号。" />
        ) : query.error ? (
          <StateView type="error" title="产品目录加载失败" description={formatApiError(query.error).message} />
        ) : view === "series" ? (
          <Table<ProductSeries>
            rowKey="id"
            scroll={{ x: 780 }}
            dataSource={filteredSeries}
            pagination={false}
            columns={[
              {
                title: "产品系列",
                render: (_, item) => (
                  <div>
                    <div className="cell-title">{item.name_zh}</div>
                    <div className="cell-sub">{item.name_en || item.code}</div>
                  </div>
                ),
              },
              {
                title: "前端业务分类",
                width: 130,
                render: (_, item) => {
                  const meta = businessTypeLabels[item.business_type];
                  return <Tag color={meta?.color}>{meta?.label ?? item.business_type}</Tag>;
                },
              },
              {
                title: "归属对象",
                width: 130,
                render: (_, item) => <Tag>{targetKindLabels[item.target_kind] ?? item.target_kind}</Tag>,
              },
              {
                title: "型号数",
                width: 90,
                render: (_, item) => modelCountBySeries.get(item.id) ?? 0,
              },
              {
                title: "状态",
                width: 90,
                render: (_, item) => (
                  <Tag color={item.status === "active" ? "green" : "default"}>
                    {item.status === "active" ? "启用" : "停用"}
                  </Tag>
                ),
              },
              { title: "排序", dataIndex: "sort_order", width: 80 },
              {
                title: "操作",
                width: 220,
                render: (_, item) => (
                  <Space>
                    <Button
                      type="link"
                      disabled={item.status !== "active"}
                      onClick={() => {
                        setView("models");
                        openModel("new", item.id);
                      }}
                    >
                      添加型号
                    </Button>
                    <Button type="link" onClick={() => openSeries(item)}>
                      编辑
                    </Button>
                    <Popconfirm
                      title="删除这个产品系列？"
                      description="存在关联型号的系列无法删除。"
                      onConfirm={() => void removeSeries(item)}
                    >
                      <Button type="link" danger>
                        删除
                      </Button>
                    </Popconfirm>
                  </Space>
                ),
              },
            ]}
          />
        ) : (
          <Table<ProductModel>
            rowKey="id"
            scroll={{ x: 900 }}
            dataSource={filteredModels}
            pagination={{ pageSize: 20, showSizeChanger: false }}
            columns={[
              {
                title: "产品型号",
                render: (_, item) => (
                  <div>
                    <div className="cell-title">{item.name_zh}</div>
                    <div className="cell-sub">{item.name_en || item.code}</div>
                  </div>
                ),
              },
              {
                title: "所属产品系列",
                render: (_, item) => seriesById.get(item.series_id)?.name_zh ?? "—",
              },
              {
                title: "前端业务分类",
                width: 120,
                render: (_, item) => {
                  const series = seriesById.get(item.series_id);
                  if (!series) return "—";
                  const meta = businessTypeLabels[series.business_type];
                  return <Tag color={meta?.color}>{meta?.label ?? series.business_type}</Tag>;
                },
              },
              {
                title: "数据接入协议",
                width: 120,
                render: (_, item) => (
                  <Tag>{sourceFamilyLabels[item.source_family] ?? item.source_family}</Tag>
                ),
              },
              {
                title: "归属对象",
                width: 120,
                render: (_, item) => {
                  const series = seriesById.get(item.series_id);
                  return series ? targetKindLabels[series.target_kind] : "—";
                },
              },
              {
                title: "状态",
                width: 90,
                render: (_, item) => (
                  <Tag color={item.status === "active" ? "green" : "default"}>
                    {item.status === "active" ? "启用" : "停用"}
                  </Tag>
                ),
              },
              { title: "排序", dataIndex: "sort_order", width: 80 },
              {
                title: "操作",
                width: 150,
                render: (_, item) => (
                  <Space>
                    <Button type="link" onClick={() => openModel(item)}>
                      编辑
                    </Button>
                    <Popconfirm
                      title="删除这个产品型号？"
                      description="已被设备或节点引用的型号无法删除。"
                      onConfirm={() => void removeModel(item)}
                    >
                      <Button type="link" danger>
                        删除
                      </Button>
                    </Popconfirm>
                  </Space>
                ),
              },
            ]}
          />
        )}
      </Card>

      <Drawer
        title={editingSeries === "new" ? "新增产品系列" : "编辑产品系列"}
        open={Boolean(editingSeries)}
        onClose={() => {
          setEditingSeries(null);
          seriesForm.resetFields();
        }}
        size={420}
        extra={
          <Space>
            <Button
              onClick={() => {
                setEditingSeries(null);
                seriesForm.resetFields();
              }}
            >
              取消
            </Button>
            <Button type="primary" loading={busy} onClick={() => void saveSeries()}>
              保存
            </Button>
          </Space>
        }
      >
        <Form form={seriesForm} layout="vertical">
          {editingSeries && editingSeries !== "new" && (
            <Form.Item label="稳定编码">
              <Typography.Text code copyable>
                {editingSeries.code}
              </Typography.Text>
            </Form.Item>
          )}
          <Form.Item name="name_zh" label="中文名称" rules={[{ required: true, message: "请输入中文名称" }]}>
            <Input placeholder="例如 全自动生态定位观测站" />
          </Form.Item>
          <Form.Item name="name_en" label="英文名称">
            <Input placeholder="选填" />
          </Form.Item>
          <Form.Item
            name="business_type"
            label="前端业务分类"
            rules={[{ required: true, message: "请选择前端业务分类" }]}
            tooltip="决定该系列在用户端设备列表中的一级分类（如独立站、组网站、碳汇站、视频站）"
          >
            <Select
              options={Object.entries(businessTypeLabels).map(([k, v]) => ({
                value: k,
                label: v.label,
              }))}
            />
          </Form.Item>
          <Form.Item
            name="target_kind"
            label="归属对象"
            rules={[{ required: true, message: "请选择归属对象" }]}
            tooltip="主设备 / 网关分配给 devices；组网子节点分配给 LoRaWAN 物理节点库存"
          >
            <Select
              options={Object.entries(targetKindLabels).map(([k, label]) => ({
                value: k,
                label,
              }))}
            />
          </Form.Item>
          <Form.Item name="status" label="状态">
            <Select
              options={[
                { value: "active", label: "启用" },
                { value: "inactive", label: "停用" },
              ]}
            />
          </Form.Item>
          <Form.Item name="sort_order" label="排序">
            <InputNumber precision={0} style={{ width: "100%" }} />
          </Form.Item>
        </Form>
      </Drawer>

      <Drawer
        title={editingModel === "new" ? "新增产品型号" : "编辑产品型号"}
        open={Boolean(editingModel)}
        onClose={() => {
          setEditingModel(null);
          modelForm.resetFields();
        }}
        size={420}
        extra={
          <Space>
            <Button
              onClick={() => {
                setEditingModel(null);
                modelForm.resetFields();
              }}
            >
              取消
            </Button>
            <Button type="primary" loading={busy} onClick={() => void saveModel()}>
              保存
            </Button>
          </Space>
        }
      >
        <Form form={modelForm} layout="vertical">
          <Form.Item
            name="series_id"
            label="所属产品系列"
            rules={[{ required: true, message: "请选择产品系列" }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              onChange={(nextSeriesId) => {
                const target = seriesById.get(nextSeriesId);
                if (target?.target_kind === "node") {
                  modelForm.setFieldValue("source_family", "lorawan_v2");
                }
              }}
              options={seriesList.map((s) => ({
                value: s.id,
                label: `${s.name_zh}（${businessTypeLabels[s.business_type]?.label ?? s.business_type} · ${targetKindLabels[s.target_kind]}）`,
                disabled: s.status !== "active" && s.id !== (editingModel !== "new" ? editingModel?.series_id : undefined),
              }))}
            />
          </Form.Item>
          {editingModel && editingModel !== "new" && (
            <Form.Item label="稳定编码">
              <Typography.Text code copyable>
                {editingModel.code}
              </Typography.Text>
            </Form.Item>
          )}
          <Form.Item name="name_zh" label="型号中文名称" rules={[{ required: true, message: "请输入中文名称" }]}>
            <Input placeholder="例如 ZC500 / GT200 / LR100" />
          </Form.Item>
          <Form.Item name="name_en" label="型号英文名称">
            <Input placeholder="选填" />
          </Form.Item>
          <Form.Item
            name="source_family"
            label="数据接入服务协议"
            rules={[{ required: true, message: "请选择数据接入协议" }]}
            tooltip="同一产品系列下不同型号可使用不同数据接收协议（例如 LM-FLUX 走 THCPN，MCS40/CS50 走碳汇服务）"
          >
            <Select
              disabled={selectedModelSeries?.target_kind === "node"}
              options={Object.entries(sourceFamilyLabels).map(([k, label]) => ({
                value: k,
                label,
              }))}
            />
          </Form.Item>
          {modelFamily && modelFamily !== "camera" && selectedModelSeries?.target_kind !== "node" &&
            <Form.Item name="operation_defaults" label="默认运维能力">
              <OperationSettings level="model" disabled={busy}/>
            </Form.Item>}
          {modelFamily==="thcpn" && <Form.Item label="影像类型模板" tooltip="按设备图片通道编码精确匹配。更新将影响该型号所有沿用模板的设备，单台指定值优先。">
            <Form.List name="channels">
              {(fields,{add,remove})=><Space direction="vertical">
                {fields.map(({key,name})=><Space key={key} align="start">
                  <Form.Item name={[name,"code"]} rules={[{required:true,whitespace:true,message:"填写通道编码"}]}>
                    <Input placeholder="图片通道编码" maxLength={256}/>
                  </Form.Item>
                  <Form.Item name={[name,"type"]} rules={[{required:true,message:"选择影像类型"}]}>
                    <Select placeholder="影像类型" style={{minWidth:145}} options={imageTypes}/>
                  </Form.Item>
                  <Button danger type="text" onClick={()=>remove(name)}>移除</Button>
                </Space>)}
                <Button onClick={()=>add()}>添加图片通道</Button>
              </Space>}
            </Form.List>
          </Form.Item>}
          <Form.Item name="status" label="状态">
            <Select
              options={[
                { value: "active", label: "启用" },
                { value: "inactive", label: "停用" },
              ]}
            />
          </Form.Item>
          <Form.Item name="sort_order" label="排序">
            <InputNumber precision={0} style={{ width: "100%" }} />
          </Form.Item>
        </Form>
      </Drawer>
    </>
  );
}
