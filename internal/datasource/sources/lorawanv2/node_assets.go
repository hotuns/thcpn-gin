package lorawanv2

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/deviceclassification"
)

type PhysicalNodeProductUpdate struct {
	PhysicalNodeID    uuid.UUID  `json:"physical_node_id"`
	ExternalID        int64      `json:"id"`
	SN                string     `json:"sn"`
	ProductModelID    *uuid.UUID `json:"product_model_id,omitempty"`
	ProductName       string     `json:"product_name,omitempty"`
	ProductSeriesID   *uuid.UUID `json:"product_series_id,omitempty"`
	ProductSeriesName string     `json:"product_series_name,omitempty"`
}

// ProjectNodeAssets adds platform identity without changing upstream bindings or pagination.
func (s *Service) ProjectNodeAssets(ctx context.Context, source uuid.UUID, raw json.RawMessage) (json.RawMessage, error) {
	var page map[string]json.RawMessage
	var entries []map[string]json.RawMessage
	if json.Unmarshal(raw, &page) != nil || json.Unmarshal(page["data"], &entries) != nil || entries == nil {
		return nil, apperr.New(apperr.KindDataSource, "invalid physical node inventory")
	}
	if len(entries) == 0 {
		return raw, nil
	}
	var nodes []PhysicalNode
	if err := json.Unmarshal(page["data"], &nodes); err != nil {
		return nil, err
	}
	ids := make([]int64, len(nodes))
	for i, n := range nodes {
		if n.ID <= 0 || n.SN == "" {
			return nil, apperr.New(apperr.KindDataSource, "invalid physical node identity")
		}
		ids[i] = n.ID
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO lorawan_physical_nodes(data_source_id,external_id,sn)
  SELECT $1,id,sn FROM jsonb_to_recordset($2::jsonb) AS node(id bigint,sn text)
  WHERE NOT EXISTS (SELECT 1 FROM lorawan_physical_nodes p WHERE p.data_source_id=$1 AND p.external_id=node.id)
  ON CONFLICT (data_source_id,external_id) DO NOTHING`, source, page["data"]); err != nil {
		return nil, err
	}
	rows, err := s.DB.Query(ctx, `SELECT n.id, n.external_id, n.asset_no, n.hardware_sn,
		n.product_model_id, COALESCE(pm.name_zh, ''), ps.id, COALESCE(ps.name_zh, '')
		FROM lorawan_physical_nodes n
		LEFT JOIN product_models pm ON pm.id = n.product_model_id
		LEFT JOIN product_series ps ON ps.id = pm.series_id
		WHERE n.data_source_id=$1 AND n.external_id=ANY($2::bigint[])`, source, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type asset struct {
		physicalNodeID uuid.UUID
		number         string
		hardware       *string
		productModelID *uuid.UUID
		productName    string
		seriesID       *uuid.UUID
		seriesName     string
	}
	assets := make(map[int64]asset, len(nodes))
	for rows.Next() {
		var id int64
		var a asset
		if err := rows.Scan(&a.physicalNodeID, &id, &a.number, &a.hardware, &a.productModelID, &a.productName, &a.seriesID, &a.seriesName); err != nil {
			return nil, err
		}
		assets[id] = a
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i, n := range nodes {
		a := assets[n.ID]
		entries[i]["physical_node_id"], _ = json.Marshal(a.physicalNodeID)
		entries[i]["asset_no"], _ = json.Marshal(a.number)
		entries[i]["hardware_sn"], _ = json.Marshal(a.hardware)
		entries[i]["product_model_id"], _ = json.Marshal(a.productModelID)
		entries[i]["product_name"], _ = json.Marshal(a.productName)
		entries[i]["product_series_id"], _ = json.Marshal(a.seriesID)
		entries[i]["product_series_name"], _ = json.Marshal(a.seriesName)
	}
	page["data"], err = json.Marshal(entries)
	if err != nil {
		return nil, err
	}
	return json.Marshal(page)
}

func (s *Service) UpdatePhysicalNodeProduct(ctx context.Context, source uuid.UUID, nodeRef string, productModelID *uuid.UUID) (PhysicalNodeProductUpdate, error) {
	if _, err := s.loadLoRaWANV2DataSource(ctx, source); err != nil {
		return PhysicalNodeProductUpdate{}, err
	}
	nodeRef = strings.TrimSpace(nodeRef)
	if nodeRef == "" {
		return PhysicalNodeProductUpdate{}, apperr.New(apperr.KindInvalidArgument, "node id is required")
	}

	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return PhysicalNodeProductUpdate{}, err
	}
	defer tx.Rollback(ctx)

	if productModelID != nil {
		if err := deviceclassification.ValidateProductModel(ctx, tx, *productModelID, "node", "lorawan_v2"); err != nil {
			return PhysicalNodeProductUpdate{}, err
		}
	}

	var updatedID uuid.UUID
	var externalID int64
	var sn string
	if parsedUUID, parseErr := uuid.Parse(nodeRef); parseErr == nil {
		err = tx.QueryRow(ctx, `UPDATE lorawan_physical_nodes
			SET product_model_id = $3, synced_at = now()
			WHERE data_source_id = $1 AND id = $2
			RETURNING id, external_id, sn`, source, parsedUUID, productModelID).Scan(&updatedID, &externalID, &sn)
	} else if parsedInt, parseErr := strconv.ParseInt(nodeRef, 10, 64); parseErr == nil && parsedInt > 0 {
		err = tx.QueryRow(ctx, `UPDATE lorawan_physical_nodes
			SET product_model_id = $3, synced_at = now()
			WHERE data_source_id = $1 AND external_id = $2
			RETURNING id, external_id, sn`, source, parsedInt, productModelID).Scan(&updatedID, &externalID, &sn)
	} else {
		return PhysicalNodeProductUpdate{}, apperr.New(apperr.KindInvalidArgument, "invalid node_id")
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return PhysicalNodeProductUpdate{}, apperr.New(apperr.KindNotFound, "physical node not found")
	}
	if err != nil {
		return PhysicalNodeProductUpdate{}, apperr.Wrap(apperr.KindInternal, "update physical node product", err)
	}

	result := PhysicalNodeProductUpdate{
		PhysicalNodeID: updatedID,
		ExternalID:     externalID,
		SN:             sn,
		ProductModelID: productModelID,
	}
	if productModelID != nil {
		if err := tx.QueryRow(ctx, `SELECT pm.name_zh, ps.id, ps.name_zh
			FROM product_models pm
			JOIN product_series ps ON ps.id = pm.series_id
			WHERE pm.id = $1`, *productModelID).Scan(&result.ProductName, &result.ProductSeriesID, &result.ProductSeriesName); err != nil {
			return PhysicalNodeProductUpdate{}, err
		}
	}
	return result, tx.Commit(ctx)
}
