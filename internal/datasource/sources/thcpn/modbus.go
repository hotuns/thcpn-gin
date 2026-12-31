package thcpn

import (
	"context"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"thcpn-gin/internal/apperr"
	"thcpn-gin/internal/audit"
	"thcpn-gin/internal/datasource/platform"
)

const (
	crcLowHigh = "low_high"
	crcHighLow = "high_low"
)

// Only RTU read requests with a valid checksum are safe to parameterize.
type RegisterRead struct {
	Address  byte   `json:"address"`
	Function byte   `json:"function"`
	Register uint16 `json:"register"`
	Count    uint16 `json:"count"`
	CRCOrder string `json:"crc_order,omitempty"`
}

func checksum(frame []byte) uint16 {
	crc := uint16(0xffff)
	for _, b := range frame {
		crc ^= uint16(b)
		for i := 0; i < 8; i++ {
			if crc&1 != 0 {
				crc = crc>>1 ^ 0xa001
			} else {
				crc >>= 1
			}
		}
	}
	return crc
}

func parseRegisterRead(command, declared string) (RegisterRead, bool) {
	b, err := hex.DecodeString(strings.Join(strings.Fields(command), ""))
	if err != nil || len(b) != 8 {
		return RegisterRead{}, false
	}
	r := RegisterRead{Address: b[0], Function: b[1], Register: binary.BigEndian.Uint16(b[2:]), Count: binary.BigEndian.Uint16(b[4:])}
	// Equal CRC bytes cannot establish the order of an undocumented legacy command.
	if b[6] == b[7] && declared == "" {
		return RegisterRead{}, false
	}
	crc := checksum(b[:6])
	switch {
	case (declared == "" || declared == crcLowHigh) && crc == binary.LittleEndian.Uint16(b[6:]):
		r.CRCOrder = crcLowHigh
	case (declared == "" || declared == crcHighLow) && crc == binary.BigEndian.Uint16(b[6:]):
		r.CRCOrder = crcHighLow
	default:
		return RegisterRead{}, false
	}
	return r, r.valid()
}

func (r RegisterRead) valid() bool {
	// Vendor devices also use addresses 0 and 248–255. Address is already a byte.
	return (r.Function == 3 || r.Function == 4) && r.Count >= 1 && r.Count <= 125 && int(r.Register)+int(r.Count) <= 65536
}
func (r RegisterRead) Command() (string, error) {
	if !r.valid() {
		return "", apperr.New(apperr.KindInvalidArgument, "请检查功能码（03/04）、起始寄存器和读取数量（1–125）")
	}
	b := []byte{r.Address, r.Function, 0, 0, 0, 0, 0, 0}
	binary.BigEndian.PutUint16(b[2:], r.Register)
	binary.BigEndian.PutUint16(b[4:], r.Count)
	switch r.CRCOrder {
	case "", crcLowHigh:
		binary.LittleEndian.PutUint16(b[6:], checksum(b[:6]))
	case crcHighLow:
		binary.BigEndian.PutUint16(b[6:], checksum(b[:6]))
	default:
		return "", apperr.New(apperr.KindInvalidArgument, "CRC16 字节顺序必须为 low_high 或 high_low")
	}
	return strings.ToUpper(hex.EncodeToString(b)), nil
}

type Candidate struct {
	ID          int64     `json:"id"`
	Model       string    `json:"sensor_type"`
	Description string    `json:"description"`
	Address     byte      `json:"address"`
	Command     string    `json:"command"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type queryer interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func candidates(ctx context.Context, db queryer, ids []int64) ([][]Candidate, error) {
	sql := `SELECT t.id,t.sensor_type,coalesce(t.description,''),t.params->>'command',t.updated_at,
 coalesce(v.config#>>'{modbus_read,crc_order}',''),
 jsonb_build_array(t.sensor_type,t.port,t.port_num,t.driver,t.params-'command',t.metrics,
 (v.config - 'modbus_read' - 'port_nums') #- '{params,command}')::text
 FROM sensor_templates t JOIN sensor_template_variants v ON v.template_id=t.id
 WHERE t.status='active' AND v.status='active' AND v.source_family='thcpn'
 AND lower(t.driver)='modbusrtu' AND t.port='485' AND jsonb_typeof(t.params->'command')='string'
 AND t.params->>'command'=v.config#>>'{params,command}' AND ($1::bigint[] IS NULL OR t.id=ANY($1))
 ORDER BY t.sensor_type,t.id LIMIT 5001`
	if ids != nil {
		sql += " FOR UPDATE OF t,v"
	}
	rows, err := db.Query(ctx, sql, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	groups := [][]Candidate{}
	index := map[string]int{}
	for count := 0; rows.Next(); count++ {
		if count >= 5000 {
			return nil, apperr.New(apperr.KindInvalidArgument, "单次最多检查 5000 个 Modbus 模板")
		}
		var c Candidate
		var declared, base string
		if err := rows.Scan(&c.ID, &c.Model, &c.Description, &c.Command, &c.UpdatedAt, &declared, &base); err != nil {
			return nil, err
		}
		r, ok := parseRegisterRead(c.Command, declared)
		if !ok {
			continue
		}
		c.Address = r.Address
		k := fmt.Sprintf("%d/%d/%d/%s/%s", r.Function, r.Register, r.Count, r.CRCOrder, base)
		i, exists := index[k]
		if !exists {
			i = len(groups)
			index[k] = i
			groups = append(groups, nil)
		}
		groups[i] = append(groups[i], c)
	}
	duplicates := [][]Candidate{}
	for _, group := range groups {
		if len(group) > 1 {
			duplicates = append(duplicates, group)
		}
	}
	return duplicates, rows.Err()
}

func (s *Service) DuplicateTemplates(ctx context.Context) ([][]Candidate, error) {
	return candidates(ctx, s.DB, nil)
}

type MergeSelection struct {
	ID        int64     `json:"id"`
	UpdatedAt time.Time `json:"updated_at"`
}

// Preserve old template identities, source commands and any existing device snapshots.
func (s *Service) MergeTemplates(ctx context.Context, keep int64, items []MergeSelection, entry audit.RecordInput) error {
	if len(items) < 2 || len(items) > 5000 {
		return apperr.New(apperr.KindInvalidArgument, "请选择需要合并的一组模板")
	}
	times := map[int64]time.Time{}
	ids := []int64{}
	for _, x := range items {
		times[x.ID] = x.UpdatedAt
		ids = append(ids, x.ID)
	}
	if _, ok := times[keep]; !ok || len(times) != len(ids) {
		return apperr.New(apperr.KindInvalidArgument, "请选择要保留的模板")
	}
	return pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		groups, err := candidates(ctx, tx, ids)
		if err != nil {
			return err
		}
		changed := apperr.New(apperr.KindConflict, "模板已变化或协议、指标不一致，请重新核对")
		if len(groups) != 1 || len(groups[0]) != len(ids) {
			return changed
		}
		for _, x := range groups[0] {
			if !x.UpdatedAt.Equal(times[x.ID]) {
				return changed
			}
		}
		if _, err = tx.Exec(ctx, `UPDATE sensor_templates SET status='disabled',updated_at=now(),updated_by=$3 WHERE id=ANY($1) AND id<>$2`, ids, keep, entry.ActorAdminID); err != nil {
			return err
		}
		entry.Reason = fmt.Sprintf("keep %d, candidates %v", keep, ids)
		_, err = audit.RecordTx(ctx, tx, entry)
		return err
	})
}

// A structured declaration is optional. Existing custom commands remain opaque.
func compileCommand(config map[string]any, params map[string]any) error {
	raw, ok := config["modbus_read"]
	if !ok {
		return nil
	}
	// Do not turn a missing or null address into an explicit broadcast address.
	var input struct {
		RegisterRead
		Address *byte `json:"address"`
	}
	port := strings.ToLower(strings.TrimSpace(platform.StringValue(config["port"])))
	if json.Unmarshal(platform.MustJSON(raw), &input) != nil || input.Address == nil ||
		(port != "485" && port != "rs485" && port != "rs-485" && port != "rs 485") {
		return apperr.New(apperr.KindInvalidArgument, "请检查 485 接口及 Modbus 模板参数，通信地址须为 0–255 的整数")
	}
	r := input.RegisterRead
	r.Address = *input.Address
	command, err := r.Command()
	if err != nil {
		return err
	}
	variant, _ := config["params"].(map[string]any)
	if params == nil || variant == nil {
		return apperr.New(apperr.KindInvalidArgument, "缺少 Modbus 采集参数")
	}
	// Keep the original spelling on a metadata-only save.
	if original, ok := params["command"].(string); ok && strings.EqualFold(strings.Join(strings.Fields(original), ""), command) {
		command = original
	}
	params["command"] = command
	variant["command"] = command
	return nil
}
