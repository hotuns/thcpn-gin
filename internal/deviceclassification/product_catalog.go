package deviceclassification

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/db/sqlc"
	"thcpn-gin/internal/imagery"
)

type ProductSeries struct {
	ID            uuid.UUID `json:"id"`
	Code          string    `json:"code"`
	NameZH        string    `json:"name_zh"`
	NameEN        string    `json:"name_en"`
	BusinessType  string    `json:"business_type"`
	TargetKind    string    `json:"target_kind"`
	Status        string    `json:"status"`
	SortOrder     int       `json:"sort_order"`
	SystemDefined bool      `json:"system_defined"`
}

type ProductModel struct {
	OperationDefaults map[string]bool   `json:"operation_defaults,omitempty"`
	ImageDefaults     map[string]string `json:"image_defaults,omitempty"`
	ID                uuid.UUID         `json:"id"`
	SeriesID          uuid.UUID         `json:"series_id"`
	Code              string            `json:"code"`
	NameZH            string            `json:"name_zh"`
	NameEN            string            `json:"name_en"`
	SourceFamily      string            `json:"source_family"`
	Status            string            `json:"status"`
	SortOrder         int               `json:"sort_order"`
	SystemDefined     bool              `json:"system_defined"`
}

type ProductCatalog struct {
	Series []ProductSeries `json:"series"`
	Models []ProductModel  `json:"models"`
}

func isValidBusinessType(value string) bool {
	switch value {
	case "standalone", "network", "carbon", "camera":
		return true
	default:
		return false
	}
}

func isValidTargetKind(value string) bool {
	return value == "device" || value == "node"
}

func isValidSourceFamily(value string) bool {
	switch value {
	case "thcpn", "lorawan_v2", "carbon", "camera":
		return true
	default:
		return false
	}
}

func isValidCatalogStatus(value string) bool {
	return value == "active" || value == "inactive"
}

func (s *Service) ProductCatalog(ctx context.Context, includeInactive bool) (ProductCatalog, error) {
	result := ProductCatalog{
		Series: []ProductSeries{},
		Models: []ProductModel{},
	}

	seriesQuery := `SELECT id, code, name_zh, name_en, business_type, target_kind, status, sort_order, system_defined FROM product_series`
	if !includeInactive {
		seriesQuery += ` WHERE status = 'active'`
	}
	seriesQuery += ` ORDER BY sort_order, name_zh, id`
	seriesRows, err := s.db.Query(ctx, seriesQuery)
	if err != nil {
		return result, apperr.Wrap(apperr.KindInternal, "list product series", err)
	}
	defer seriesRows.Close()
	for seriesRows.Next() {
		var item ProductSeries
		if err := seriesRows.Scan(&item.ID, &item.Code, &item.NameZH, &item.NameEN, &item.BusinessType, &item.TargetKind, &item.Status, &item.SortOrder, &item.SystemDefined); err != nil {
			return result, err
		}
		result.Series = append(result.Series, item)
	}
	if err := seriesRows.Err(); err != nil {
		return result, err
	}

	modelsQuery := `SELECT m.id, m.series_id, m.code, m.name_zh, m.name_en, m.source_family, m.status, m.sort_order, m.system_defined, COALESCE((SELECT jsonb_object_agg(stream_code,image_type) FROM product_image_defaults WHERE model_id=m.id),'{}'::jsonb), COALESCE((SELECT jsonb_object_agg(capability_code,enabled) FROM product_operation_defaults WHERE model_id=m.id),'{}'::jsonb)
		FROM product_models m
		JOIN product_series s ON s.id = m.series_id`
	if !includeInactive {
		modelsQuery += ` WHERE m.status = 'active' AND s.status = 'active'`
	}
	modelsQuery += ` ORDER BY m.sort_order, m.name_zh, m.id`
	modelRows, err := s.db.Query(ctx, modelsQuery)
	if err != nil {
		return result, apperr.Wrap(apperr.KindInternal, "list product models", err)
	}
	defer modelRows.Close()
	for modelRows.Next() {
		var item ProductModel
		if err := modelRows.Scan(&item.ID, &item.SeriesID, &item.Code, &item.NameZH, &item.NameEN, &item.SourceFamily, &item.Status, &item.SortOrder, &item.SystemDefined, &item.ImageDefaults, &item.OperationDefaults); err != nil {
			return result, err
		}
		result.Models = append(result.Models, item)
	}
	return result, modelRows.Err()
}

func (s *Service) UpsertProductSeries(ctx context.Context, item ProductSeries) (ProductSeries, error) {
	item.Code = strings.TrimSpace(item.Code)
	item.NameZH = strings.TrimSpace(item.NameZH)
	item.NameEN = strings.TrimSpace(item.NameEN)
	item.BusinessType = strings.TrimSpace(item.BusinessType)
	item.TargetKind = strings.TrimSpace(item.TargetKind)
	item.Status = strings.TrimSpace(item.Status)

	if item.NameZH == "" {
		return ProductSeries{}, apperr.New(apperr.KindInvalidArgument, "产品系列中文名称不能为空")
	}
	if !isValidBusinessType(item.BusinessType) {
		return ProductSeries{}, apperr.New(apperr.KindInvalidArgument, "无效的业务展示分类（business_type）")
	}
	if item.TargetKind == "" {
		item.TargetKind = "device"
	}
	if !isValidTargetKind(item.TargetKind) {
		return ProductSeries{}, apperr.New(apperr.KindInvalidArgument, "无效的归属对象类型（target_kind）")
	}
	if item.Status == "" {
		item.Status = "active"
	}
	if !isValidCatalogStatus(item.Status) {
		return ProductSeries{}, apperr.New(apperr.KindInvalidArgument, "无效的状态")
	}

	tx, err := s.db.Begin(ctx)
	if err != nil {
		return ProductSeries{}, err
	}
	defer tx.Rollback(ctx)

	if item.ID == uuid.Nil {
		if item.Code == "" {
			item.Code = "series_" + uuid.NewString()
		}
		err = tx.QueryRow(ctx, `INSERT INTO product_series (code, name_zh, name_en, business_type, target_kind, status, sort_order)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
			RETURNING id, system_defined`,
			item.Code, item.NameZH, item.NameEN, item.BusinessType, item.TargetKind, item.Status, item.SortOrder,
		).Scan(&item.ID, &item.SystemDefined)
	} else {
		var currentTargetKind string
		if err := tx.QueryRow(ctx, `SELECT target_kind FROM product_series WHERE id=$1 FOR UPDATE`, item.ID).Scan(&currentTargetKind); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ProductSeries{}, apperr.New(apperr.KindNotFound, "产品系列不存在")
			}
			return ProductSeries{}, apperr.Wrap(apperr.KindInternal, "load product series", err)
		}
		if currentTargetKind != item.TargetKind {
			var inUse bool
			if item.TargetKind == "node" {
				if err := tx.QueryRow(ctx, `SELECT EXISTS (
					SELECT 1 FROM devices d JOIN product_models m ON m.id = d.product_model_id WHERE m.series_id = $1
				) OR EXISTS (
					SELECT 1 FROM product_models m WHERE m.series_id = $1 AND m.source_family <> 'lorawan_v2'
				)`, item.ID).Scan(&inUse); err != nil {
					return ProductSeries{}, err
				}
				if inUse {
					return ProductSeries{}, apperr.New(apperr.KindConflict, "该系列已关联设备或包含非 LoRaWAN 型号，不能切换为子节点系列")
				}
			} else {
				if err := tx.QueryRow(ctx, `SELECT EXISTS (
					SELECT 1 FROM lorawan_physical_nodes n JOIN product_models m ON m.id = n.product_model_id WHERE m.series_id = $1
				)`, item.ID).Scan(&inUse); err != nil {
					return ProductSeries{}, err
				}
				if inUse {
					return ProductSeries{}, apperr.New(apperr.KindConflict, "该系列已关联 LoRaWAN 物理节点，不能切换为设备系列")
				}
			}
		}
		err = tx.QueryRow(ctx, `UPDATE product_series
			SET name_zh=$2, name_en=$3, business_type=$4, target_kind=$5, status=$6, sort_order=$7, updated_at=now()
			WHERE id=$1
			RETURNING code, system_defined`,
			item.ID, item.NameZH, item.NameEN, item.BusinessType, item.TargetKind, item.Status, item.SortOrder,
		).Scan(&item.Code, &item.SystemDefined)
	}
	if err != nil {
		return ProductSeries{}, mapCatalogWriteError(err, "保存产品系列失败")
	}
	return item, tx.Commit(ctx)
}

func (s *Service) DeleteProductSeries(ctx context.Context, id uuid.UUID) error {
	result, err := s.db.Exec(ctx, `DELETE FROM product_series WHERE id=$1`, id)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23503" {
		return apperr.New(apperr.KindConflict, "该产品系列下仍有产品型号，无法删除")
	}
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "delete product series", err)
	}
	if result.RowsAffected() == 0 {
		return apperr.New(apperr.KindNotFound, "产品系列不存在")
	}
	return nil
}

func (s *Service) UpsertProductModel(ctx context.Context, item ProductModel) (ProductModel, error) {
	item.Code = strings.TrimSpace(item.Code)
	item.NameZH = strings.TrimSpace(item.NameZH)
	item.NameEN = strings.TrimSpace(item.NameEN)
	item.SourceFamily = strings.TrimSpace(item.SourceFamily)
	item.Status = strings.TrimSpace(item.Status)

	if item.SeriesID == uuid.Nil {
		return ProductModel{}, apperr.New(apperr.KindInvalidArgument, "请选择产品型号所属的系列")
	}
	if item.NameZH == "" {
		return ProductModel{}, apperr.New(apperr.KindInvalidArgument, "产品型号中文名称不能为空")
	}
	if !isValidSourceFamily(item.SourceFamily) {
		return ProductModel{}, apperr.New(apperr.KindInvalidArgument, "无效的数据接入服务协议（source_family）")
	}
	if item.Status == "" {
		item.Status = "active"
	}
	if !isValidCatalogStatus(item.Status) {
		return ProductModel{}, apperr.New(apperr.KindInvalidArgument, "无效的状态")
	}

	tx, err := s.db.Begin(ctx)
	if err != nil {
		return ProductModel{}, err
	}
	defer tx.Rollback(ctx)

	var seriesTargetKind string
	err = tx.QueryRow(ctx, `SELECT target_kind FROM product_series WHERE id=$1 FOR SHARE`, item.SeriesID).Scan(&seriesTargetKind)
	if errors.Is(err, pgx.ErrNoRows) {
		return ProductModel{}, apperr.New(apperr.KindInvalidArgument, "所属产品系列不存在")
	}
	if err != nil {
		return ProductModel{}, err
	}
	if seriesTargetKind == "node" && item.SourceFamily != "lorawan_v2" {
		return ProductModel{}, apperr.New(apperr.KindInvalidArgument, "组网子节点系列仅支持 lorawan_v2 协议")
	}

	if item.ID == uuid.Nil {
		if item.Code == "" {
			item.Code = "model_" + uuid.NewString()
		}
		err = tx.QueryRow(ctx, `INSERT INTO product_models (series_id, code, name_zh, name_en, source_family, status, sort_order)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
			RETURNING id, system_defined`,
			item.SeriesID, item.Code, item.NameZH, item.NameEN, item.SourceFamily, item.Status, item.SortOrder,
		).Scan(&item.ID, &item.SystemDefined)
	} else {
		var currentTargetKind, currentFamily string
		err = tx.QueryRow(ctx, `SELECT s.target_kind,m.source_family FROM product_models m JOIN product_series s ON s.id = m.series_id WHERE m.id=$1 FOR UPDATE OF m`, item.ID).Scan(&currentTargetKind, &currentFamily)
		if err == nil && currentFamily != item.SourceFamily {
			var used bool
			if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM devices WHERE product_model_id=$1) OR EXISTS(SELECT 1 FROM lorawan_physical_nodes WHERE product_model_id=$1)`, item.ID).Scan(&used); err != nil {
				return ProductModel{}, err
			}
			if used {
				return ProductModel{}, apperr.New(apperr.KindConflict, "该型号已有设备，不能更改接入服务")
			}
		}
		if errors.Is(err, pgx.ErrNoRows) {
			return ProductModel{}, apperr.New(apperr.KindNotFound, "产品型号不存在")
		}
		if err != nil {
			return ProductModel{}, err
		}
		if currentTargetKind != seriesTargetKind {
			var inUse bool
			if seriesTargetKind == "node" {
				if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM devices WHERE product_model_id=$1)`, item.ID).Scan(&inUse); err != nil {
					return ProductModel{}, err
				}
				if inUse {
					return ProductModel{}, apperr.New(apperr.KindConflict, "该产品型号已关联设备，不能移入子节点系列")
				}
			} else {
				if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM lorawan_physical_nodes WHERE product_model_id=$1)`, item.ID).Scan(&inUse); err != nil {
					return ProductModel{}, err
				}
				if inUse {
					return ProductModel{}, apperr.New(apperr.KindConflict, "该产品型号已关联 LoRaWAN 物理节点，不能移入设备系列")
				}
			}
		}
		err = tx.QueryRow(ctx, `UPDATE product_models
			SET series_id=$2, name_zh=$3, name_en=$4, source_family=$5, status=$6, sort_order=$7, updated_at=now()
			WHERE id=$1
			RETURNING code, system_defined`,
			item.ID, item.SeriesID, item.NameZH, item.NameEN, item.SourceFamily, item.Status, item.SortOrder,
		).Scan(&item.Code, &item.SystemDefined)
	}
	if err != nil {
		return ProductModel{}, mapCatalogWriteError(err, "保存产品型号失败")
	}
	if item.OperationDefaults != nil {
		if len(item.OperationDefaults) > 0 && (seriesTargetKind == "node" || item.SourceFamily == "camera") {
			return ProductModel{}, apperr.New(apperr.KindInvalidArgument, "视频站和物理节点不支持运维默认值")
		}
		if _, err := tx.Exec(ctx, "DELETE FROM product_operation_defaults WHERE model_id=$1", item.ID); err != nil {
			return ProductModel{}, err
		}
		for code, enabled := range item.OperationDefaults {
			if !IsOperation(code) {
				return ProductModel{}, apperr.New(apperr.KindInvalidArgument, "仅支持设置固件升级和设备校准")
			}
			if _, err := tx.Exec(ctx, "INSERT INTO product_operation_defaults(model_id,capability_code,enabled) VALUES($1,$2,$3)", item.ID, code, enabled); err != nil {
				return ProductModel{}, err
			}
		}
	}
	if item.ImageDefaults != nil {
		if len(item.ImageDefaults) > 256 || (len(item.ImageDefaults) > 0 && (seriesTargetKind == "node" || item.SourceFamily != "thcpn")) {
			return ProductModel{}, apperr.New(apperr.KindInvalidArgument, "仅 THCPN 设备型号支持影像模板，最多 256 个通道")
		}
		if _, err := tx.Exec(ctx, "DELETE FROM product_image_defaults WHERE model_id=$1", item.ID); err != nil {
			return ProductModel{}, err
		}
		for code, typ := range item.ImageDefaults {
			if code == "" || strings.TrimSpace(code) != code || len(code) > 256 || !imagery.Valid(typ) {
				return ProductModel{}, apperr.New(apperr.KindInvalidArgument, "影像模板的通道编码或类型无效")
			}
			if _, err := tx.Exec(ctx, "INSERT INTO product_image_defaults(model_id,stream_code,image_type) VALUES($1,$2,$3)", item.ID, code, typ); err != nil {
				return ProductModel{}, err
			}
		}
	}
	return item, tx.Commit(ctx)
}

func (s *Service) DeleteProductModel(ctx context.Context, id uuid.UUID) error {
	result, err := s.db.Exec(ctx, `DELETE FROM product_models WHERE id=$1`, id)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23503" {
		return apperr.New(apperr.KindConflict, "该产品型号已被设备或节点使用，无法删除")
	}
	if err != nil {
		return apperr.Wrap(apperr.KindInternal, "delete product model", err)
	}
	if result.RowsAffected() == 0 {
		return apperr.New(apperr.KindNotFound, "产品型号不存在")
	}
	return nil
}

// ValidateProductModel verifies that modelID belongs to an active product model in an active series,
// and optionally matches expected target_kind ('device' | 'node') and source_family.
func ValidateProductModel(ctx context.Context, db sqlc.DBTX, modelID uuid.UUID, expectedTargetKind string, expectedSourceFamily string) error {
	var targetKind, sourceFamily string
	err := db.QueryRow(ctx, `SELECT s.target_kind, m.source_family
		FROM product_models m
		JOIN product_series s ON s.id = m.series_id
		WHERE m.id = $1 AND m.status = 'active' AND s.status = 'active' FOR SHARE OF m,s`, modelID).Scan(&targetKind, &sourceFamily)
	if errors.Is(err, pgx.ErrNoRows) {
		return apperr.New(apperr.KindInvalidArgument, "请选择启用系列下的具体产品型号")
	}
	if err != nil {
		return err
	}
	if expectedTargetKind != "" && targetKind != expectedTargetKind {
		if expectedTargetKind == "node" {
			return apperr.New(apperr.KindInvalidArgument, "物理节点仅可选择组网子节点系列的产品型号")
		}
		return apperr.New(apperr.KindInvalidArgument, "主设备不能选择仅用于物理子节点的产品型号")
	}
	if expectedSourceFamily != "" && sourceFamily != expectedSourceFamily {
		return apperr.New(apperr.KindInvalidArgument, "所选产品型号的数据接收协议与当前设备不匹配")
	}
	return nil
}

func DeviceSourceFamily(ctx context.Context, db sqlc.DBTX, deviceID uuid.UUID) (string, error) {
	var family string
	err := db.QueryRow(ctx, `SELECT COALESCE(src.source_family, CASE WHEN d.device_type='camera' THEN 'camera' ELSE '' END)
        FROM devices d LEFT JOIN device_source_refs ref ON d.id=ref.device_id AND ref.status='active'
        LEFT JOIN data_sources src ON src.id=ref.data_source_id
        WHERE d.id=$1
		ORDER BY ref.created_at DESC
		LIMIT 1`, deviceID).Scan(&family)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return family, err
}

func mapCatalogWriteError(err error, fallback string) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch pgErr.Code {
		case "23505":
			return apperr.Wrap(apperr.KindConflict, "编码已存在，请更换编码", err)
		case "23503", "23514":
			return apperr.Wrap(apperr.KindInvalidArgument, fallback, err)
		}
	}
	return apperr.Wrap(apperr.KindInvalidArgument, fallback, err)
}
